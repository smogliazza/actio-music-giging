// SPDX-License-Identifier: Apache-2.0
#![allow(clippy::unwrap_used)]
mod common;
use std::{net::SocketAddr, time::Duration};

use common::*;
use futures_util::{SinkExt, StreamExt};
use musical_sketch_api::{MIGRATOR, housekeeping};
use serde_json::{Value, json};
use sqlx::PgPool;
use tokio::{net::TcpStream, time::timeout};
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, connect_async,
    tungstenite::{Error, Message, client::IntoClientRequest},
};

struct Socket(WebSocketStream<MaybeTlsStream<TcpStream>>);

impl Socket {
    async fn send(&mut self, value: Value) {
        self.0.send(Message::text(value.to_string())).await.unwrap();
    }
    /// The next message of a kind; `None` once the server has hung up.
    async fn next(&mut self, kind: &str) -> Option<Value> {
        loop {
            let message = timeout(Duration::from_secs(5), self.0.next()).await.expect("a message in time")?;
            match message {
                Ok(Message::Text(text)) => {
                    let value: Value = serde_json::from_str(&text).unwrap();
                    if value["kind"] == kind {
                        return Some(value);
                    }
                }
                Ok(Message::Close(_)) | Err(_) => return None,
                Ok(_) => {}
            }
        }
    }
    async fn command(&mut self, id: &str, command: Value) {
        self.send(json!({ "kind": "command", "command_id": id, "command": command })).await;
    }
}

struct Server {
    app: TestApp,
    address: SocketAddr,
}

impl Server {
    async fn start(db: PgPool) -> Self {
        let app = app(db);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let service = app.router.clone().into_make_service_with_connect_info::<SocketAddr>();
        tokio::spawn(async move { axum::serve(listener, service).await });
        Self { app, address }
    }
    async fn try_connect(&self, client: &Client, id: &str, origin: Option<&str>) -> Result<Socket, u16> {
        let mut request = format!("ws://{}/api/v1/jams/{id}/socket", self.address).into_client_request().unwrap();
        request.headers_mut().insert("cookie", client.cookie_header().parse().unwrap());
        if let Some(origin) = origin {
            request.headers_mut().insert("origin", origin.parse().unwrap());
        }
        match connect_async(request).await {
            Ok((socket, _)) => Ok(Socket(socket)),
            Err(Error::Http(response)) => Err(response.status().as_u16()),
            Err(error) => panic!("{error}"),
        }
    }
    async fn connect(&self, client: &Client, id: &str) -> Socket {
        self.try_connect(client, id, Some(ORIGIN)).await.ok().unwrap()
    }
    /// Connects and waits until the session has taken the client in.
    async fn join(&self, client: &Client, id: &str) -> Socket {
        let mut socket = self.connect(client, id).await;
        socket.next("snapshot").await.unwrap();
        socket
    }
    /// A director, their arrangement and the running session.
    async fn session(&self) -> (Client, String, Value) {
        let mut director = self.app.user("ana").await;
        let diagram = director.save_new("Live").await;
        let jam = director.post("/jams", json!({ "diagram_id": diagram })).await.expect(201);
        (director, diagram, jam)
    }
    async fn guest(&self, jam: &Value, name: &str) -> Client {
        let mut guest = self.app.client();
        guest.post("/jams/join", json!({ "code": jam["code"], "name": name })).await.expect(200);
        guest
    }
}

fn id(jam: &Value) -> String {
    jam["id"].as_str().unwrap().to_owned()
}

fn at(step: usize, section: &str, measure: i32) -> Value {
    json!({ "step_index": step, "section_id": section, "measure": measure, "tick": 0 })
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn performers_follow_the_director(db: PgPool) {
    let server = Server::start(db).await;
    let (director, _, jam) = server.session().await;
    let guest = server.guest(&jam, "Drums").await;
    let mut lead = server.connect(&director, &id(&jam)).await;
    let mut drums = server.connect(&guest, &id(&jam)).await;
    assert_eq!(lead.next("snapshot").await.unwrap()["role"], "director");
    let snapshot = drums.next("snapshot").await.unwrap();
    assert_eq!((&snapshot["role"], &snapshot["state"]["status"]), (&json!("performer"), &json!("stopped")));
    let people = drums.next("participants").await.unwrap();
    assert_eq!(people["participants"][1]["name"], "Drums");

    lead.command("c1", json!({ "type": "transport.start", "position": at(0, "intro", 0) })).await;
    lead.command("c2", json!({ "type": "transport.position", "position": at(0, "intro", 1) })).await;
    assert_eq!(lead.next("ack").await.unwrap(), json!({ "kind": "ack", "command_id": "c1", "sequence": 1 }));
    let start = drums.next("event").await.unwrap()["event"].clone();
    assert_eq!((&start["type"], &start["payload"]["status"]), (&json!("transport.start"), &json!("playing")));
    let report = drums.next("event").await.unwrap()["event"].clone();
    // Sequences count events; the state version counts changes.
    assert_eq!((&report["sequence"], &report["state_version"]), (&json!(2), &json!(1)));

    drums.send(json!({ "kind": "ping", "client_time": 5.0 })).await;
    assert_eq!(drums.next("pong").await.unwrap()["client_time"], 5.0);
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn performers_cannot_control_the_session(db: PgPool) {
    let server = Server::start(db).await;
    let (_, _, jam) = server.session().await;
    let mut guest = server.guest(&jam, "Bass").await;
    let mut bass = server.connect(&guest, &id(&jam)).await;
    bass.command("x", json!({ "type": "transport.stop" })).await;
    assert_eq!(bass.next("rejected").await.unwrap()["code"], "forbidden");
    // The pass opens this session and nothing else.
    guest.post(&format!("/jams/{}/close", id(&jam)), json!({})).await.refused(401, "unauthenticated");
    guest.get("/diagrams").await.refused(401, "unauthenticated");
    guest.get(&format!("/jams/{}/document", id(&jam))).await.expect(200);
    let mut ben = server.app.user("ben").await;
    let other = ben.save_new("Other").await;
    let other = ben.post("/jams", json!({ "diagram_id": other })).await.expect(201);
    guest.get(&format!("/jams/{}", id(&other))).await.refused(404, "not_found");
    assert_eq!(server.try_connect(&guest, &id(&other), Some(ORIGIN)).await.err(), Some(404));
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn the_handshake_checks_identity_and_origin(db: PgPool) {
    let server = Server::start(db).await;
    let (director, _, jam) = server.session().await;
    let id = id(&jam);
    assert_eq!(server.try_connect(&director, &id, Some("https://evil.example")).await.err(), Some(403));
    assert_eq!(server.try_connect(&director, &id, None).await.err(), Some(403));
    assert_eq!(server.try_connect(&server.app.client(), &id, Some(ORIGIN)).await.err(), Some(404));
    let mut stranger = server.app.client();
    stranger.post("/jams/join", json!({ "code": "ZZZZZZ", "name": "x" })).await.refused(404, "not_found");
    stranger.get(&format!("/jams/{id}")).await.refused(404, "not_found");
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn bad_messages_do_no_harm(db: PgPool) {
    let server = Server::start(db).await;
    let (director, _, jam) = server.session().await;
    let mut lead = server.connect(&director, &id(&jam)).await;
    lead.send(json!({ "kind": "audio", "data": "AAAA" })).await;
    assert_eq!(lead.next("rejected").await.unwrap()["code"], "invalid_message");
    lead.command("far", json!({ "type": "transport.seek", "position": at(77, "intro", 0) })).await;
    assert_eq!(lead.next("rejected").await.unwrap()["code"], "invalid_position");
    lead.0.send(Message::binary(vec![0u8; 16])).await.unwrap();
    assert!(lead.next("event").await.is_none(), "audio-like frames end the connection");
    let mut lead = server.connect(&director, &id(&jam)).await;
    lead.send(json!({ "kind": "x".repeat(10_000) })).await;
    assert!(lead.next("event").await.is_none(), "oversized messages end the connection");
    let mut lead = server.connect(&director, &id(&jam)).await;
    for _ in 0..200 {
        if lead.0.send(Message::text(r#"{"kind":"ping","client_time":1}"#)).await.is_err() {
            break;
        }
    }
    assert!(lead.next("event").await.is_none(), "floods end the connection");
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn a_resent_command_runs_once(db: PgPool) {
    let server = Server::start(db).await;
    let (director, _, jam) = server.session().await;
    let mut lead = server.connect(&director, &id(&jam)).await;
    let command = json!({ "type": "section.change", "step_index": 1 });
    lead.command("same", command.clone()).await;
    lead.command("same", command).await;
    assert_eq!(lead.next("ack").await.unwrap()["sequence"], 1);
    assert_eq!(lead.next("ack").await.unwrap()["sequence"], 1);
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn a_restarted_server_continues_where_it_was(db: PgPool) {
    let (director, guest, jam) = {
        let server = Server::start(db.clone()).await;
        let (director, _, jam) = server.session().await;
        let guest = server.guest(&jam, "Keys").await;
        let mut lead = server.connect(&director, &id(&jam)).await;
        lead.command("c1", json!({ "type": "transport.start", "position": at(1, "verse", 2) })).await;
        lead.next("ack").await.unwrap();
        (director, guest, jam)
    };
    let server = Server::start(db).await;
    let mut keys = server.connect(&guest, &id(&jam)).await;
    let snapshot = keys.next("snapshot").await.unwrap();
    assert_eq!((&snapshot["sequence"], &snapshot["state"]["position"]), (&json!(1), &at(1, "verse", 2)));
    let mut lead = server.connect(&director, &id(&jam)).await;
    lead.command("c2", json!({ "type": "transport.stop" })).await;
    assert_eq!(keys.next("event").await.unwrap()["event"]["sequence"], 2);
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn a_new_revision_applies_only_when_the_director_activates_it(db: PgPool) {
    let server = Server::start(db).await;
    let (mut director, diagram, jam) = server.session().await;
    let mut guest = server.guest(&jam, "Sax").await;
    let mut sax = server.connect(&guest, &id(&jam)).await;
    let mut lead = server.connect(&director, &id(&jam)).await;
    let path = format!("/diagrams/{diagram}");
    let mut document = director.get(&path).await.expect(200)["document"].clone();
    document["title"] = json!("Changed");
    director.put(&path, json!({ "expected_revision": 1, "document": document })).await.expect(200);
    let active = format!("/jams/{}/document", id(&jam));
    assert_eq!(guest.get(&active).await.expect(200)["document"]["title"], "Live");

    let activate = |revision: i32| json!({ "type": "revision.activate", "revision": revision, "path_id": "short", "position": at(0, "intro", 0) });
    lead.command("a9", activate(9)).await;
    assert_eq!(lead.next("rejected").await.unwrap()["code"], "not_found");
    lead.command("a2", activate(2)).await;
    assert_eq!(sax.next("event").await.unwrap()["event"]["diagram_revision"], 2);
    let now = guest.get(&active).await.expect(200);
    assert_eq!((&now["revision"], &now["document"]["title"]), (&json!(2), &json!("Changed")));
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn ending_a_session_reaches_everyone(db: PgPool) {
    let server = Server::start(db.clone()).await;
    let (mut director, diagram, jam) = server.session().await;
    let mut guest = server.guest(&jam, "Horn").await;
    let mut horn = server.join(&guest, &id(&jam)).await;
    director.post(&format!("/jams/{}/close", id(&jam)), json!({})).await.expect(204);
    assert!(horn.next("closed").await.is_some());
    guest.get(&format!("/jams/{}", id(&jam))).await.refused(404, "not_found");

    // Deleting the arrangement ends its sessions too, and so does walking away.
    let jam = director.post("/jams", json!({ "diagram_id": diagram })).await.expect(201);
    let mut lead = server.join(&director, &id(&jam)).await;
    director.delete(&format!("/diagrams/{diagram}")).await.expect(204);
    assert!(lead.next("closed").await.is_some());
    let other = director.save_new("Other").await;
    let jam = director.post("/jams", json!({ "diagram_id": other })).await.expect(201);
    let mut lead = server.join(&director, &id(&jam)).await;
    sqlx::query("UPDATE jam_sessions SET last_activity_at = now() - interval '13 hours'").execute(&db).await.unwrap();
    housekeeping(&server.app.state).await.unwrap();
    assert!(lead.next("closed").await.is_some());
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn a_session_has_room_for_64_connections(db: PgPool) {
    let server = Server::start(db).await;
    let (director, _, jam) = server.session().await;
    let mut open = Vec::new();
    for _ in 0..64 {
        let mut socket = server.connect(&director, &id(&jam)).await;
        socket.next("snapshot").await.unwrap();
        open.push(socket);
    }
    let mut extra = server.connect(&director, &id(&jam)).await;
    assert!(extra.next("snapshot").await.is_none());
    open.pop().unwrap().0.close(None).await.unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(server.connect(&director, &id(&jam)).await.next("snapshot").await.is_some());
}
