// SPDX-License-Identifier: Apache-2.0
use std::time::Duration;

use axum::{
    extract::{
        State, WebSocketUpgrade,
        ws::{CloseFrame, Message, Utf8Bytes, WebSocket, close_code},
    },
    http::HeaderMap,
    response::Response,
};
use axum_extra::extract::cookie::CookieJar;
use futures_util::{SinkExt, StreamExt, stream::SplitSink};
use governor::{Quota, RateLimiter};
use serde::Deserialize;
use tokio::{
    sync::broadcast::error::RecvError,
    time::{Instant, MissedTickBehavior, interval, timeout},
};
use uuid::Uuid;

use super::{
    handlers::authorize,
    hub::{self, Broadcast, Member, Role, Session},
};
use crate::{
    auth::ClientIp,
    domain::jam::Command,
    error::{ApiError, ApiResult, Path},
    limits::Key,
    state::{AppState, Inner},
};

const MAX_MESSAGE: usize = 8 * 1024;
const HEARTBEAT: Duration = Duration::from_secs(20);
const SILENCE_LIMIT: Duration = Duration::from_secs(60);
const SEND_LIMIT: Duration = Duration::from_secs(10);
const MESSAGES_PER_SECOND: std::num::NonZeroU32 = std::num::NonZeroU32::new(20).expect("not zero");

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
enum ClientMessage {
    Command { command_id: String, command: Command },
    Ping { client_time: f64 },
}

/// Open the live connection
///
/// The caller is identified, and the page's origin checked, before the
/// connection is accepted. Messages follow `packages/shared-types/src/jam.ts`.
#[utoipa::path(get, path = "/jams/{id}/socket", tag = "jam", params(("id" = Uuid, Path)), responses((status = 101), (status = 404, body = crate::error::ErrorBody)))]
pub async fn connect(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    upgrade: WebSocketUpgrade,
) -> ApiResult<Response> {
    state.limits.socket.check(Key::Ip(ip))?;
    // Browsers send cookies with cross-site WebSocket requests, so the origin must be ours.
    if headers.get("origin").is_none_or(|origin| origin != state.config.public_url.as_str()) {
        return Err(ApiError::Forbidden { code: "forbidden_origin", message: "this origin may not connect" });
    }
    let member = authorize(&state, id, &jar).await?;
    Ok(upgrade.max_message_size(MAX_MESSAGE).max_frame_size(MAX_MESSAGE).on_upgrade(move |socket| async move {
        serve(&state, id, member, jar, socket).await;
    }))
}

type Sink = SplitSink<WebSocket, Message>;

/// `false` when the client is gone or too slow to take the message.
async fn send(sink: &mut Sink, message: Message) -> bool {
    matches!(timeout(SEND_LIMIT, sink.send(message)).await, Ok(Ok(())))
}

async fn close(sink: &mut Sink, code: u16, reason: &'static str) {
    let frame = CloseFrame { code, reason: Utf8Bytes::from_static(reason) };
    let _ = send(sink, Message::Close(Some(frame))).await;
}

/// The session is over, or over for this client. Either way, do not reconnect.
async fn end(sink: &mut Sink) {
    let _ = send(sink, Message::text(r#"{"kind":"closed"}"#)).await;
    close(sink, close_code::NORMAL, "closed").await;
}

async fn serve(state: &Inner, id: Uuid, member: Member, jar: CookieJar, socket: WebSocket) {
    let (mut sink, stream) = socket.split();
    let (session, events, snapshot) = match state.hub.connect(id, &member).await {
        Ok(joined) => joined,
        Err(error) => {
            let _ = send(&mut sink, Message::Text(hub::rejected(None, "unavailable", &error.to_string()))).await;
            return close(&mut sink, close_code::AGAIN, "unavailable").await;
        }
    };
    if send(&mut sink, Message::Text(snapshot)).await {
        converse(state, &session, &member, &jar, sink, stream, events).await;
    }
    state.hub.leave(&session, &member).await;
}

async fn converse(
    state: &Inner,
    session: &Session,
    member: &Member,
    jar: &CookieJar,
    mut sink: Sink,
    mut stream: futures_util::stream::SplitStream<WebSocket>,
    mut events: tokio::sync::broadcast::Receiver<Broadcast>,
) {
    let rate = RateLimiter::direct(Quota::per_second(MESSAGES_PER_SECOND));
    let mut heartbeat = interval(HEARTBEAT);
    heartbeat.set_missed_tick_behavior(MissedTickBehavior::Delay);
    let mut last_heard = Instant::now();
    loop {
        let delivered = tokio::select! {
            event = events.recv() => match event {
                Ok(Broadcast::Text(text)) => send(&mut sink, Message::Text(text)).await,
                Ok(Broadcast::Closed) => return end(&mut sink).await,
                // Too far behind to replay. A snapshot holds everything that matters.
                Err(RecvError::Lagged(_)) => {
                    metrics::counter!("jam_lagged_total").increment(1);
                    events = events.resubscribe();
                    match state.hub.snapshot(session, member.role).await {
                        Ok(snapshot) => send(&mut sink, Message::Text(snapshot)).await,
                        Err(_) => false,
                    }
                }
                Err(RecvError::Closed) => false,
            },
            _ = heartbeat.tick() => {
                if last_heard.elapsed() > SILENCE_LIMIT {
                    return close(&mut sink, close_code::POLICY, "timeout").await;
                }
                // Signing out elsewhere or ending the session must also end this connection.
                match authorize(state, session.id, jar).await {
                    Ok(now) if now.role == member.role => send(&mut sink, Message::Ping(Default::default())).await,
                    Ok(_) | Err(ApiError::NotFound) => return end(&mut sink).await,
                    // The database is briefly away. Performers keep what they have.
                    Err(_) => true,
                }
            },
            incoming = stream.next() => {
                let Some(Ok(message)) = incoming else { return };
                last_heard = Instant::now();
                if rate.check().is_err() {
                    return close(&mut sink, close_code::POLICY, "rate limit").await;
                }
                match message {
                    Message::Text(text) => {
                        let reply = respond(state, session, member, &text).await;
                        send(&mut sink, Message::Text(reply)).await
                    }
                    Message::Binary(_) => return close(&mut sink, close_code::UNSUPPORTED, "text only").await,
                    Message::Close(_) => return,
                    Message::Ping(_) | Message::Pong(_) => true,
                }
            },
        };
        if !delivered {
            return;
        }
    }
}

async fn respond(state: &Inner, session: &Session, member: &Member, text: &str) -> Utf8Bytes {
    let (command_id, command) = match serde_json::from_str(text) {
        Ok(ClientMessage::Ping { client_time }) => return hub::pong(client_time),
        Ok(ClientMessage::Command { command_id, .. }) if command_id.is_empty() || command_id.len() > 64 => {
            return hub::rejected(None, "invalid_message", "command_id must have 1 to 64 bytes");
        }
        Ok(ClientMessage::Command { command_id, command }) => (command_id, command),
        Err(_) => return hub::rejected(None, "invalid_message", "that is not a message this session understands"),
    };
    if member.role != Role::Director {
        return hub::rejected(Some(&command_id), "forbidden", "only the director controls the session");
    }
    match state.hub.execute(session, &command_id, &command).await {
        Ok(sequence) => hub::ack(&command_id, sequence),
        Err(ApiError::Invalid { code, message }) => hub::rejected(Some(&command_id), code, &message),
        Err(ApiError::NotFound) => {
            hub::rejected(Some(&command_id), "not_found", "that revision or session does not exist")
        }
        Err(error) => {
            tracing::error!(?error, "jam command failed");
            hub::rejected(Some(&command_id), "internal", "the command could not be stored; try again")
        }
    }
}
