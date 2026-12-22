// SPDX-License-Identifier: Apache-2.0
//! Load checks for Jam Mode. Run on their own, in release mode:
//! `cargo test --release --test load -- --ignored --nocapture --test-threads 1`
#![allow(clippy::unwrap_used)]
mod common;
use std::{
    net::SocketAddr,
    time::{Duration, Instant},
};

use common::*;
use futures_util::{SinkExt, StreamExt, future::join_all};
use musical_sketch_api::{
    MIGRATOR,
    domain::jam::Command,
    jam::hub::{Member, Role},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tokio::net::TcpStream;
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, connect_async,
    tungstenite::{Message, client::IntoClientRequest},
};

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

async fn serve(app: &TestApp) -> SocketAddr {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let service = app.router.clone().into_make_service_with_connect_info::<SocketAddr>();
    tokio::spawn(async move { axum::serve(listener, service).await });
    address
}

async fn connect(address: SocketAddr, cookies: &str, id: &str) -> Socket {
    let mut request = format!("ws://{address}/api/v1/jams/{id}/socket").into_client_request().unwrap();
    request.headers_mut().insert("cookie", cookies.parse().unwrap());
    request.headers_mut().insert("origin", ORIGIN.parse().unwrap());
    let mut socket = connect_async(request).await.unwrap().0;
    wait(&mut socket, "snapshot").await;
    socket
}

async fn wait(socket: &mut Socket, kind: &str) -> Value {
    loop {
        let message = tokio::time::timeout(Duration::from_secs(20), socket.next()).await.unwrap().unwrap().unwrap();
        if let Message::Text(text) = message {
            let value: Value = serde_json::from_str(&text).unwrap();
            if value["kind"] == kind {
                return value;
            }
        }
    }
}

fn percentile(sorted: &[Duration], p: usize) -> Duration {
    sorted[(sorted.len() - 1) * p / 100]
}

async fn session(director: &mut Client) -> Value {
    let diagram = director.save_new("Load").await;
    director.post("/jams", json!({ "diagram_id": diagram })).await.expect(201)
}

/// 20 bands of 20 performers, each director sending 5 commands a second.
#[sqlx::test(migrator = "MIGRATOR")]
#[ignore = "load test"]
async fn many_bands_play_at_once(db: PgPool) {
    const BANDS: usize = 20;
    const PERFORMERS: usize = 20;
    const COMMANDS: usize = 50;
    let app = app(db);
    let address = serve(&app).await;
    let mut bands = Vec::new();
    for band in 0..BANDS {
        let mut director = app.user(&format!("d{band}")).await;
        let jam = session(&mut director).await;
        let id = jam["id"].as_str().unwrap().to_owned();
        let mut guest = app.client();
        guest.post("/jams/join", json!({ "code": jam["code"], "name": "p" })).await.expect(200);
        let lead = connect(address, &director.cookie_header(), &id).await;
        let cookies = guest.cookie_header();
        let performers = join_all((0..PERFORMERS).map(|_| connect(address, &cookies, &id))).await;
        bands.push((lead, performers));
    }
    let tasks = bands.into_iter().map(|(mut lead, performers)| {
        tokio::spawn(async move {
            let (sent, _) = tokio::sync::watch::channel(vec![None::<Instant>; COMMANDS + 1]);
            let listeners = performers.into_iter().map(|mut socket| {
                let sent = sent.subscribe();
                tokio::spawn(async move {
                    let mut delays = Vec::with_capacity(COMMANDS);
                    for expected in 1..=COMMANDS {
                        let event = wait(&mut socket, "event").await;
                        assert_eq!(event["event"]["sequence"], expected, "events arrive complete and in order");
                        delays.push(sent.borrow()[expected].unwrap().elapsed());
                    }
                    delays
                })
            });
            let listeners: Vec<_> = listeners.collect();
            for n in 1..=COMMANDS {
                let command = json!({ "type": "section.change", "step_index": n % 4 });
                let message = json!({ "kind": "command", "command_id": n.to_string(), "command": command });
                sent.send_modify(|s| s[n] = Some(Instant::now()));
                lead.send(Message::text(message.to_string())).await.unwrap();
                wait(&mut lead, "ack").await;
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
            join_all(listeners).await.into_iter().flat_map(Result::unwrap).collect::<Vec<_>>()
        })
    });
    let mut delays: Vec<Duration> = join_all(tasks).await.into_iter().flat_map(Result::unwrap).collect();
    delays.sort_unstable();
    let (p50, p95, p99) = (percentile(&delays, 50), percentile(&delays, 95), percentile(&delays, 99));
    println!("{} deliveries: p50 {p50:?}, p95 {p95:?}, p99 {p99:?}, max {:?}", delays.len(), delays.last().unwrap());
    assert_eq!(delays.len(), BANDS * PERFORMERS * COMMANDS);
    assert!(p95 < Duration::from_millis(100));
}

/// A venue's Wi-Fi returns and everyone reconnects at the same moment, ten times.
#[sqlx::test(migrator = "MIGRATOR")]
#[ignore = "load test"]
async fn a_reconnect_storm_recovers(db: PgPool) {
    let app = app(db);
    let address = serve(&app).await;
    let mut director = app.user("ana").await;
    let mut bands = Vec::new();
    for _ in 0..5 {
        let jam = session(&mut director).await;
        let mut guest = app.client();
        guest.post("/jams/join", json!({ "code": jam["code"], "name": "p" })).await.expect(200);
        bands.push((jam["id"].as_str().unwrap().to_owned(), guest.cookie_header()));
    }
    let mut slowest = Duration::ZERO;
    for _ in 0..10 {
        let start = Instant::now();
        let all = bands.iter().flat_map(|(id, cookies)| (0..60).map(move |_| connect(address, cookies, id)));
        let sockets = join_all(all).await;
        slowest = slowest.max(start.elapsed());
        assert_eq!(sockets.len(), 300);
        drop(sockets);
        // Every dropped connection must free its place for the next round.
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    println!("300 clients reconnected in at most {slowest:?}");
    assert!(slowest < Duration::from_secs(3));
}

/// One performer's device stops reading. Nobody else may notice.
#[sqlx::test(migrator = "MIGRATOR")]
#[ignore = "load test"]
async fn a_stalled_client_does_not_hold_up_the_band(db: PgPool) {
    let app = app(db);
    let address = serve(&app).await;
    let mut director = app.user("ana").await;
    let id = session(&mut director).await["id"].as_str().unwrap().to_owned();
    let cookies = director.cookie_header();
    let _stalled = connect(address, &cookies, &id).await;
    let mut healthy = connect(address, &cookies, &id).await;
    let member = Member { id: uuid::Uuid::new_v4(), name: "Lead".into(), role: Role::Director };
    let (session, _, _) = app.state.hub.connect(id.parse().unwrap(), &member).await.unwrap();
    let mut slowest = Duration::ZERO;
    // At about 400 bytes per event this overruns every buffer on the way.
    for n in 1..=30_000 {
        let command = Command::ChangeSection { step_index: n % 4 };
        let start = Instant::now();
        app.state.hub.execute(&session, &n.to_string(), &command).await.unwrap();
        slowest = slowest.max(start.elapsed());
        if n % 1000 == 0 {
            while wait(&mut healthy, "event").await["event"]["sequence"] != n {}
        }
    }
    println!("slowest command beside a stalled client: {slowest:?}");
    assert!(slowest < Duration::from_millis(500));
}
