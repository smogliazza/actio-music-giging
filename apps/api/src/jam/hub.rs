// SPDX-License-Identifier: Apache-2.0
//! The authority for running sessions. One lock per session orders its
//! commands. Each result is stored before anyone hears of it, so a restarted
//! server continues from exactly what performers last saw.
use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    ops::DerefMut,
    sync::Arc,
};

use axum::extract::ws::Utf8Bytes;
use chrono::Utc;
use serde::Serialize;
use sqlx::{PgPool, types::Json};
use tokio::sync::{MappedMutexGuard, Mutex, MutexGuard, broadcast};
use uuid::Uuid;

use crate::{
    domain::{
        document::Document,
        jam::{Command, JamState, PROTOCOL_VERSION},
    },
    error::{ApiError, ApiResult},
};

/// Messages a slow client may fall behind before it is sent a snapshot instead.
const BACKLOG: usize = 64;
const MAX_CONNECTIONS: usize = 64;
const REMEMBERED_COMMANDS: usize = 256;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Director,
    Performer,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Member {
    pub id: Uuid,
    pub name: String,
    pub role: Role,
}

#[derive(Serialize)]
struct Participant<'a> {
    id: Uuid,
    name: &'a str,
    role: Role,
    connected: bool,
}

#[derive(Serialize)]
struct Envelope<'a> {
    event_id: Uuid,
    session_id: Uuid,
    sequence: i64,
    server_timestamp: chrono::DateTime<Utc>,
    diagram_revision: i32,
    state_version: i64,
    r#type: &'a str,
    payload: &'a JamState,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum ServerMessage<'a> {
    Snapshot {
        protocol_version: u32,
        session_id: Uuid,
        diagram_id: Uuid,
        diagram_revision: i32,
        sequence: i64,
        state_version: i64,
        server_timestamp: chrono::DateTime<Utc>,
        role: Role,
        state: &'a JamState,
    },
    Event {
        event: Envelope<'a>,
    },
    Participants {
        participants: Vec<Participant<'a>>,
    },
    Ack {
        command_id: &'a str,
        sequence: i64,
    },
    Rejected {
        command_id: Option<&'a str>,
        code: &'a str,
        message: &'a str,
    },
    Pong {
        client_time: f64,
        server_time: i64,
    },
}

fn encode(message: &ServerMessage<'_>) -> Utf8Bytes {
    // These types contain nothing that serialisation can fail on.
    serde_json::to_string(message).unwrap_or_default().into()
}

pub fn ack(command_id: &str, sequence: i64) -> Utf8Bytes {
    encode(&ServerMessage::Ack { command_id, sequence })
}

pub fn rejected(command_id: Option<&str>, code: &str, message: &str) -> Utf8Bytes {
    encode(&ServerMessage::Rejected { command_id, code, message })
}

pub fn pong(client_time: f64) -> Utf8Bytes {
    encode(&ServerMessage::Pong { client_time, server_time: Utc::now().timestamp_millis() })
}

#[derive(Clone)]
pub enum Broadcast {
    Text(Utf8Bytes),
    Closed,
}

/// In-memory copy of one active session.
pub struct Loaded {
    pub diagram_id: Uuid,
    pub revision: i32,
    pub state: JamState,
    pub sequence: i64,
    pub state_version: i64,
    document: Arc<Document>,
    director: Member,
    /// Open connections by member. One member may have several devices.
    connected: BTreeMap<Uuid, (Member, usize)>,
    /// Lets a director resend after a lost acknowledgement without repeating the action.
    recent: VecDeque<(String, i64)>,
}

pub struct Session {
    pub id: Uuid,
    events: broadcast::Sender<Broadcast>,
    loaded: Mutex<Option<Loaded>>,
}

pub struct Hub {
    db: PgPool,
    sessions: Mutex<HashMap<Uuid, Arc<Session>>>,
}

async fn load_document(db: &PgPool, diagram_id: Uuid, revision: i32) -> ApiResult<Document> {
    let value = sqlx::query_scalar!(
        "SELECT document FROM diagram_versions WHERE diagram_id = $1 AND revision = $2",
        diagram_id,
        revision
    )
    .fetch_one(db)
    .await?;
    Ok(Document::from_value(value)?)
}

impl Session {
    /// Locks the session, loading it if this is the first use since startup.
    async fn lock(&self, db: &PgPool) -> ApiResult<MappedMutexGuard<'_, Loaded>> {
        let mut guard = self.loaded.lock().await;
        if guard.is_none() {
            let row = sqlx::query!(
                r#"SELECT j.diagram_id, j.diagram_revision, j.sequence, j.state_version, j.state AS "state: Json<JamState>",
                     j.director_id, u.display_name
                   FROM jam_sessions j JOIN users u ON u.id = j.director_id WHERE j.id = $1 AND j.status = 'active'"#,
                self.id
            )
            .fetch_one(db)
            .await?;
            *guard = Some(Loaded {
                document: Arc::new(load_document(db, row.diagram_id, row.diagram_revision).await?),
                diagram_id: row.diagram_id,
                revision: row.diagram_revision,
                state: row.state.0,
                sequence: row.sequence,
                state_version: row.state_version,
                director: Member { id: row.director_id, name: row.display_name, role: Role::Director },
                connected: BTreeMap::new(),
                recent: VecDeque::new(),
            });
        }
        MutexGuard::try_map(guard, Option::as_mut).map_err(|_| ApiError::NotFound)
    }

    fn snapshot_of(&self, loaded: &Loaded, role: Role) -> Utf8Bytes {
        encode(&ServerMessage::Snapshot {
            protocol_version: PROTOCOL_VERSION,
            session_id: self.id,
            diagram_id: loaded.diagram_id,
            diagram_revision: loaded.revision,
            sequence: loaded.sequence,
            state_version: loaded.state_version,
            server_timestamp: Utc::now(),
            role,
            state: &loaded.state,
        })
    }

    fn publish(&self, message: Broadcast) {
        // Fails only when nobody is listening.
        let _ = self.events.send(message);
    }

    fn publish_participants(&self, loaded: &Loaded) {
        let director = &loaded.director;
        let mut participants = vec![Participant {
            id: director.id,
            name: &director.name,
            role: Role::Director,
            connected: loaded.connected.contains_key(&director.id),
        }];
        participants.extend(
            loaded.connected.values().filter(|(m, _)| m.role == Role::Performer).map(|(m, _)| Participant {
                id: m.id,
                name: &m.name,
                role: m.role,
                connected: true,
            }),
        );
        self.publish(Broadcast::Text(encode(&ServerMessage::Participants { participants })));
    }
}

impl Hub {
    pub fn new(db: PgPool) -> Self {
        Self { db, sessions: Mutex::default() }
    }

    async fn session(&self, id: Uuid) -> Arc<Session> {
        let mut sessions = self.sessions.lock().await;
        let entry = sessions.entry(id).or_insert_with(|| {
            Arc::new(Session { id, events: broadcast::channel(BACKLOG).0, loaded: Mutex::default() })
        });
        entry.clone()
    }

    /// Joins the live session. The snapshot and the subscription are taken
    /// under one lock, so no event can fall between them.
    pub async fn connect(
        &self,
        id: Uuid,
        member: &Member,
    ) -> ApiResult<(Arc<Session>, broadcast::Receiver<Broadcast>, Utf8Bytes)> {
        let session = self.session(id).await;
        let mut loaded = session.lock(&self.db).await?;
        if loaded.connected.values().map(|(_, n)| n).sum::<usize>() >= MAX_CONNECTIONS {
            return Err(ApiError::Conflict { code: "session_full", message: "this session is full" });
        }
        loaded.connected.entry(member.id).or_insert_with(|| (member.clone(), 0)).1 += 1;
        let events = session.events.subscribe();
        let snapshot = session.snapshot_of(&loaded, member.role);
        session.publish_participants(&loaded);
        drop(loaded);
        metrics::gauge!("jam_connections").increment(1);
        Ok((session, events, snapshot))
    }

    pub async fn leave(&self, session: &Session, member: &Member) {
        metrics::gauge!("jam_connections").decrement(1);
        let mut guard = session.loaded.lock().await;
        let Some(loaded) = guard.deref_mut() else { return };
        if let Some((_, count)) = loaded.connected.get_mut(&member.id) {
            *count -= 1;
            if *count == 0 {
                loaded.connected.remove(&member.id);
            }
        }
        session.publish_participants(loaded);
    }

    pub async fn snapshot(&self, session: &Session, role: Role) -> ApiResult<Utf8Bytes> {
        let loaded = session.lock(&self.db).await?;
        Ok(session.snapshot_of(&loaded, role))
    }

    /// Revision and content that performers should be looking at now.
    pub async fn document(&self, id: Uuid) -> ApiResult<(i32, Arc<Document>)> {
        let session = self.session(id).await;
        let loaded = session.lock(&self.db).await?;
        Ok((loaded.revision, loaded.document.clone()))
    }

    /// Runs a director's command and returns its sequence number.
    pub async fn execute(&self, session: &Session, command_id: &str, command: &Command) -> ApiResult<i64> {
        let mut loaded = session.lock(&self.db).await?;
        if let Some((_, sequence)) = loaded.recent.iter().find(|(id, _)| id == command_id) {
            return Ok(*sequence);
        }
        let (revision, document) = match command {
            Command::ActivateRevision { revision, .. } => {
                (*revision, Arc::new(load_document(&self.db, loaded.diagram_id, *revision).await?))
            }
            _ => (loaded.revision, loaded.document.clone()),
        };
        let now = Utc::now();
        let state =
            loaded.state.apply(command, &document, now).map_err(|e| ApiError::invalid(e.code(), e.to_string()))?;
        let sequence = loaded.sequence + 1;
        // A position report confirms the current state; it does not change it.
        let state_version = loaded.state_version + i64::from(!matches!(command, Command::Report { .. }));
        let stored = sqlx::query!(
            "UPDATE jam_sessions SET sequence = $2, state_version = $3, state = $4, diagram_revision = $5, last_activity_at = now()
             WHERE id = $1 AND status = 'active'",
            session.id,
            sequence,
            state_version,
            Json(&state) as _,
            revision
        )
        .execute(&self.db)
        .await?;
        if stored.rows_affected() == 0 {
            return Err(ApiError::NotFound);
        }
        loaded.state = state;
        loaded.sequence = sequence;
        loaded.state_version = state_version;
        loaded.revision = revision;
        loaded.document = document;
        if loaded.recent.len() == REMEMBERED_COMMANDS {
            loaded.recent.pop_front();
        }
        loaded.recent.push_back((command_id.to_owned(), sequence));
        session.publish(Broadcast::Text(encode(&ServerMessage::Event {
            event: Envelope {
                event_id: Uuid::new_v4(),
                session_id: session.id,
                sequence,
                server_timestamp: now,
                diagram_revision: revision,
                state_version,
                r#type: command.event_type(),
                payload: &loaded.state,
            },
        })));
        metrics::counter!("jam_commands_total", "type" => command.event_type()).increment(1);
        Ok(sequence)
    }

    /// Ends every connection. The caller has already closed or deleted the row.
    pub async fn disconnect(&self, id: Uuid) {
        if let Some(session) = self.sessions.lock().await.remove(&id) {
            // Taking the lock lets a command that is being applied finish first.
            *session.loaded.lock().await = None;
            session.publish(Broadcast::Closed);
        }
    }

    /// Forgets sessions nobody is using. They load again on the next visit.
    pub async fn evict_idle(&self) {
        // While the map is locked nobody can obtain another reference.
        self.sessions.lock().await.retain(|_, session| Arc::strong_count(session) > 1);
    }

    /// Closes sessions their director left behind.
    pub async fn close_abandoned(&self) -> ApiResult<()> {
        let closed = sqlx::query_scalar!(
            "UPDATE jam_sessions SET status = 'closed', closed_at = now()
             WHERE status = 'active' AND last_activity_at < now() - interval '12 hours' RETURNING id"
        )
        .fetch_all(&self.db)
        .await?;
        for id in closed {
            self.disconnect(id).await;
        }
        Ok(())
    }
}
