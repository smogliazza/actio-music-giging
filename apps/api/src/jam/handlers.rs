// SPDX-License-Identifier: Apache-2.0

use axum::{Json, extract::State, http::StatusCode};
use axum_extra::extract::cookie::CookieJar;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;
use uuid::Uuid;

use super::hub::{Member, Role};
use crate::{
    auth::{
        ClientIp, Token,
        handlers::clean_name,
        hash_token,
        session::{self, CurrentUser},
    },
    domain::{document::Document, jam::JamState},
    error::{ApiError, ApiResult, Body, ErrorBody, Path},
    limits::Key,
    state::{AppState, Inner},
};

/// Nothing that is easily confused when read aloud or from a stand.
const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH: usize = 6;
const MAX_ACTIVE: i64 = 5;
const MAX_GUESTS: i64 = 200;
const GUEST_SECONDS: i64 = 12 * 3600;

#[derive(Serialize, ToSchema)]
pub struct JamView {
    pub id: Uuid,
    /// What performers type to join.
    pub code: String,
    pub role: Role,
    pub title: String,
    pub director: String,
    pub diagram_id: Uuid,
    pub diagram_revision: i32,
}

#[derive(Serialize, ToSchema)]
pub struct JamDocument {
    pub revision: i32,
    #[schema(value_type = HashMap<String, Value>)]
    pub document: Value,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateJam {
    pub diagram_id: Uuid,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct JoinJam {
    pub code: String,
    #[schema(min_length = 1, max_length = 40)]
    pub name: String,
}

#[derive(Serialize, ToSchema)]
pub struct JoinedJam {
    pub id: Uuid,
}

fn new_code() -> anyhow::Result<String> {
    let mut code = String::with_capacity(CODE_LENGTH);
    while code.len() < CODE_LENGTH {
        let mut byte = [0u8; 1];
        getrandom::fill(&mut byte).map_err(|e| anyhow::anyhow!("no randomness: {e}"))?;
        // Values past the last whole multiple are skipped to keep every letter equally likely.
        let index = usize::from(byte[0]);
        if index < 256 / CODE_ALPHABET.len() * CODE_ALPHABET.len() {
            code.push(char::from(CODE_ALPHABET[index % CODE_ALPHABET.len()]));
        }
    }
    Ok(code)
}

fn guest_cookie_name(state: &Inner) -> &'static str {
    if state.config.secure_cookies() { "__Secure-sketch_jam" } else { "sketch_jam" }
}

/// Works out who is asking. Strangers get the answer for a missing session.
pub async fn authorize(state: &Inner, id: Uuid, jar: &CookieJar) -> ApiResult<Member> {
    if let Some(user) = session::authenticate(state, jar).await? {
        let directs = sqlx::query_scalar!(
            "SELECT id FROM jam_sessions WHERE id = $1 AND director_id = $2 AND status = 'active'",
            id,
            user.id
        )
        .fetch_optional(&state.db)
        .await?;
        if directs.is_some() {
            return Ok(Member { id: user.id, name: user.display_name, role: Role::Director });
        }
    }
    let token = jar.get(guest_cookie_name(state)).ok_or(ApiError::NotFound)?;
    let guest = sqlx::query!(
        "SELECT p.id, p.name FROM jam_participants p JOIN jam_sessions j ON j.id = p.session_id
         WHERE p.session_id = $1 AND p.token_hash = $2 AND j.status = 'active' AND p.joined_at > now() - interval '12 hours'",
        id,
        hash_token(token.value())
    )
    .fetch_one(&state.db)
    .await?;
    Ok(Member { id: guest.id, name: guest.name, role: Role::Performer })
}

async fn view(state: &Inner, id: Uuid, role: Role) -> ApiResult<JamView> {
    let row = sqlx::query!(
        "SELECT j.code, j.diagram_id, j.diagram_revision, d.title, u.display_name FROM jam_sessions j
         JOIN diagrams d ON d.id = j.diagram_id JOIN users u ON u.id = j.director_id WHERE j.id = $1 AND j.status = 'active'",
        id
    )
    .fetch_one(&state.db)
    .await?;
    Ok(JamView {
        id,
        code: row.code,
        role,
        title: row.title,
        director: row.display_name,
        diagram_id: row.diagram_id,
        diagram_revision: row.diagram_revision,
    })
}

/// Start a Jam session for one of my arrangements
///
/// The session stays on the current revision until the director activates another.
#[utoipa::path(post, path = "/jams", operation_id = "create_jam", tag = "jam", request_body = CreateJam, responses((status = 201, body = JamView), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    user: CurrentUser,
    Body(input): Body<CreateJam>,
) -> ApiResult<(StatusCode, Json<JamView>)> {
    state.limits.write.check(Key::User(user.id))?;
    let source = sqlx::query!(
        "SELECT v.revision, v.document FROM diagrams d JOIN diagram_versions v ON v.diagram_id = d.id AND v.revision = d.current_revision
         WHERE d.id = $1 AND d.owner_id = $2",
        input.diagram_id,
        user.id
    )
    .fetch_one(&state.db)
    .await?;
    let active = sqlx::query_scalar!(
        "SELECT count(*) AS \"count!\" FROM jam_sessions WHERE director_id = $1 AND status = 'active'",
        user.id
    )
    .fetch_one(&state.db)
    .await?;
    if active >= MAX_ACTIVE {
        return Err(ApiError::Conflict {
            code: "too_many_sessions",
            message: "close one of your running sessions first",
        });
    }
    let document = Document::from_value(source.document)?;
    let initial = JamState::initial(&document, Utc::now()).map_err(|e| ApiError::invalid(e.code(), e.to_string()))?;
    let initial = serde_json::to_value(initial).map_err(|e| ApiError::Internal(e.into()))?;
    // A clash with a running session is one in hundreds of millions.
    for _ in 0..5 {
        let id = sqlx::query_scalar!(
            "INSERT INTO jam_sessions (id, code, director_id, diagram_id, diagram_revision, state) VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (code) WHERE status = 'active' DO NOTHING RETURNING id",
            Uuid::new_v4(),
            new_code()?,
            user.id,
            input.diagram_id,
            source.revision,
            initial
        )
        .fetch_optional(&state.db)
        .await?;
        if let Some(id) = id {
            state.audit("jam.create", Some(user.id), Some(&id.to_string())).await;
            return Ok((StatusCode::CREATED, Json(view(&state, id, Role::Director).await?)));
        }
    }
    Err(ApiError::Internal(anyhow::anyhow!("no free session code")))
}

/// My running sessions
#[utoipa::path(get, path = "/jams", operation_id = "my_jams", tag = "jam", responses((status = 200, body = [JamView])))]
pub async fn mine(State(state): State<AppState>, user: CurrentUser) -> ApiResult<Json<Vec<JamView>>> {
    let ids = sqlx::query_scalar!(
        "SELECT id FROM jam_sessions WHERE director_id = $1 AND status = 'active' ORDER BY created_at DESC",
        user.id
    )
    .fetch_all(&state.db)
    .await?;
    let mut sessions = Vec::with_capacity(ids.len());
    for id in ids {
        sessions.push(view(&state, id, Role::Director).await?);
    }
    Ok(Json(sessions))
}

/// Join a session as a performer
///
/// Needs no account. Sets a cookie that is valid for this session only and
/// can read but never control it.
#[utoipa::path(post, path = "/jams/join", operation_id = "join_jam", tag = "jam", request_body = JoinJam, responses((status = 200, body = JoinedJam), (status = 404, body = ErrorBody)))]
pub async fn join(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    jar: CookieJar,
    Body(input): Body<JoinJam>,
) -> ApiResult<(CookieJar, Json<JoinedJam>)> {
    state.limits.join.check(Key::Ip(ip))?;
    let name = clean_name(&input.name, 40)?;
    let code: String = input.code.chars().filter(char::is_ascii_alphanumeric).take(CODE_LENGTH + 1).collect();
    let id =
        sqlx::query_scalar!("SELECT id FROM jam_sessions WHERE code = $1 AND status = 'active'", code.to_uppercase())
            .fetch_one(&state.db)
            .await?;
    let guests = sqlx::query_scalar!("SELECT count(*) AS \"count!\" FROM jam_participants WHERE session_id = $1", id)
        .fetch_one(&state.db)
        .await?;
    if guests >= MAX_GUESTS {
        return Err(ApiError::Conflict { code: "session_full", message: "this session is full" });
    }
    let token = Token::generate()?;
    sqlx::query!(
        "INSERT INTO jam_participants (id, session_id, name, token_hash) VALUES ($1, $2, $3, $4)",
        Uuid::new_v4(),
        id,
        name,
        token.hash
    )
    .execute(&state.db)
    .await?;
    let cookie = session::build_cookie(
        &state.config,
        guest_cookie_name(&state).into(),
        token.secret,
        format!("/api/v1/jams/{id}"),
        GUEST_SECONDS,
    );
    Ok((jar.add(cookie), Json(JoinedJam { id })))
}

/// Read a session I direct or have joined
#[utoipa::path(get, path = "/jams/{id}", operation_id = "get_jam", tag = "jam", params(("id" = Uuid, Path)), responses((status = 200, body = JamView), (status = 404, body = ErrorBody)))]
pub async fn get(State(state): State<AppState>, jar: CookieJar, Path(id): Path<Uuid>) -> ApiResult<Json<JamView>> {
    let member = authorize(&state, id, &jar).await?;
    Ok(Json(view(&state, id, member.role).await?))
}

/// The arrangement at the revision that is active in the session
#[utoipa::path(get, path = "/jams/{id}/document", operation_id = "jam_document", tag = "jam", params(("id" = Uuid, Path)), responses((status = 200, body = JamDocument), (status = 404, body = ErrorBody)))]
pub async fn document(
    State(state): State<AppState>,
    jar: CookieJar,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<JamDocument>> {
    authorize(&state, id, &jar).await?;
    let (revision, document) = state.hub.document(id).await?;
    let document = serde_json::to_value(&*document).map_err(|e| ApiError::Internal(e.into()))?;
    Ok(Json(JamDocument { revision, document }))
}

/// End a session for everyone
#[utoipa::path(post, path = "/jams/{id}/close", operation_id = "close_jam", tag = "jam", params(("id" = Uuid, Path)), responses((status = 204), (status = 404, body = ErrorBody)))]
pub async fn close(State(state): State<AppState>, user: CurrentUser, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    sqlx::query_scalar!("UPDATE jam_sessions SET status = 'closed', closed_at = now() WHERE id = $1 AND director_id = $2 AND status = 'active' RETURNING id", id, user.id)
        .fetch_one(&state.db)
        .await?;
    state.hub.disconnect(id).await;
    state.audit("jam.close", Some(user.id), Some(&id.to_string())).await;
    Ok(StatusCode::NO_CONTENT)
}
