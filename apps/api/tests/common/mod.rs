// SPDX-License-Identifier: Apache-2.0
#![allow(clippy::unwrap_used, clippy::expect_used, dead_code)]
use std::{collections::BTreeMap, net::SocketAddr, path::PathBuf, time::Duration};

use axum::{
    Router,
    body::Body,
    extract::ConnectInfo,
    http::{HeaderMap, Request, StatusCode, header},
};
use http_body_util::BodyExt;
use musical_sketch_api::{
    config::{Config, GoogleConfig, MailConfig},
    http, state,
    state::AppState,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

pub const ORIGIN: &str = "http://localhost:5173";
pub const PASSWORD: &str = "correct horse battery";

pub struct TestApp {
    pub state: AppState,
    pub router: Router,
    pub mail: PathBuf,
}

/// A browser: keeps cookies and sends the headers the web app sends.
#[derive(Clone)]
pub struct Client {
    router: Router,
    pub cookies: BTreeMap<String, String>,
    pub headers: HeaderMap,
}

pub struct Reply {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub body: Value,
}

impl Reply {
    pub fn code(&self) -> &str {
        self.body["error"]["code"].as_str().unwrap_or_default()
    }
    #[track_caller]
    pub fn expect(self, status: u16) -> Value {
        assert_eq!(self.status.as_u16(), status, "{}", self.body);
        self.body
    }
    #[track_caller]
    pub fn refused(self, status: u16, code: &str) {
        assert_eq!((self.status.as_u16(), self.code()), (status, code), "{}", self.body);
    }
}

pub fn app(db: PgPool) -> TestApp {
    app_with(db, |_| ())
}

pub fn app_with(db: PgPool, adjust: impl FnOnce(&mut Config)) -> TestApp {
    let mail = std::env::temp_dir().join(format!("sketch-mail-{}", Uuid::new_v4()));
    let mut config = Config {
        listen: SocketAddr::from(([127, 0, 0, 1], 0)),
        metrics_listen: None,
        public_url: ORIGIN.into(),
        trust_proxy: false,
        google: None::<GoogleConfig>,
        mail: MailConfig::Directory(mail.clone()),
        rate_limit_scale: 1000,
    };
    adjust(&mut config);
    let state = state::build(config, db).unwrap();
    TestApp { router: http::router(state.clone()), state, mail }
}

impl Drop for TestApp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.mail);
    }
}

impl TestApp {
    pub fn client(&self) -> Client {
        let mut headers = HeaderMap::new();
        headers.insert("x-requested-with", "sketch".parse().unwrap());
        headers.insert(header::ORIGIN, ORIGIN.parse().unwrap());
        Client { router: self.router.clone(), cookies: BTreeMap::new(), headers }
    }

    /// Waits for the newest of `count` messages to an address.
    pub async fn mail_to(&self, email: &str, count: usize) -> String {
        for _ in 0..200 {
            let mut messages: Vec<_> = std::fs::read_dir(&self.mail)
                .into_iter()
                .flatten()
                .filter_map(|f| Some((f.as_ref().ok()?.file_name(), std::fs::read_to_string(f.ok()?.path()).ok()?)))
                .filter(|(_, text)| text.contains(&format!("To: {email}\n")) && text.ends_with('\n'))
                .collect();
            messages.sort();
            if messages.len() >= count {
                return messages.pop().unwrap().1;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("no mail number {count} for {email}");
    }

    pub async fn token_for(&self, email: &str, count: usize) -> String {
        let mail = self.mail_to(email, count).await;
        mail.rsplit_once('#').expect("a link").1.trim().to_owned()
    }

    /// A signed-in client with a confirmed account.
    pub async fn user(&self, name: &str) -> Client {
        let mut client = self.client();
        let email = format!("{name}@example.com");
        client
            .post("/auth/register", json!({ "email": email, "password": PASSWORD, "display_name": name }))
            .await
            .expect(202);
        let token = self.token_for(&email, 1).await;
        client.post("/auth/verify", json!({ "token": token })).await.expect(204);
        client.post("/auth/login", json!({ "email": email, "password": PASSWORD })).await.expect(200);
        client
    }
}

impl Client {
    pub async fn send(&mut self, method: &str, path: &str, body: Option<Value>) -> Reply {
        let mut request = Request::builder().method(method).uri(format!("/api/v1{path}"));
        *request.headers_mut().unwrap() = self.headers.clone();
        request = request.header(header::COOKIE, self.cookie_header());
        request = request.header(header::CONTENT_TYPE, "application/json");
        let body = body.map_or(Body::empty(), |b| Body::from(b.to_string()));
        let mut request = request.body(body).unwrap();
        request.extensions_mut().insert(ConnectInfo(SocketAddr::from(([192, 0, 2, 1], 1234))));
        let response = self.router.clone().oneshot(request).await.unwrap();
        let (parts, body) = response.into_parts();
        for cookie in parts.headers.get_all(header::SET_COOKIE) {
            let (name, value) = cookie.to_str().unwrap().split(';').next().unwrap().split_once('=').unwrap();
            if value.is_empty() {
                self.cookies.remove(name);
            } else {
                self.cookies.insert(name.into(), value.into());
            }
        }
        let bytes = body.collect().await.unwrap().to_bytes();
        Reply {
            status: parts.status,
            headers: parts.headers,
            body: serde_json::from_slice(&bytes)
                .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned())),
        }
    }
    pub fn cookie_header(&self) -> String {
        self.cookies.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("; ")
    }
    pub async fn get(&mut self, path: &str) -> Reply {
        self.send("GET", path, None).await
    }
    pub async fn post(&mut self, path: &str, body: Value) -> Reply {
        self.send("POST", path, Some(body)).await
    }
    pub async fn put(&mut self, path: &str, body: Value) -> Reply {
        self.send("PUT", path, Some(body)).await
    }
    pub async fn delete(&mut self, path: &str) -> Reply {
        self.send("DELETE", path, None).await
    }
    /// Saves a new arrangement and returns its id.
    pub async fn save_new(&mut self, title: &str) -> String {
        let created = self.post("/diagrams", json!({ "document": song(title) })).await.expect(201);
        created["id"].as_str().unwrap().to_owned()
    }
}

pub fn song(title: &str) -> Value {
    let mut document: Value = serde_json::from_str(include_str!("../../../../fixtures/valid/full-song.json")).unwrap();
    document["id"] = json!(Uuid::new_v4());
    document["title"] = json!(title);
    document["provenance"] = Value::Null;
    document
}
