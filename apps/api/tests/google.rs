// SPDX-License-Identifier: Apache-2.0
//! Google sign-in against a local issuer that signs real ID tokens.
#![allow(clippy::unwrap_used)]
mod common;
use std::{
    collections::HashMap,
    process::Command,
    sync::{Arc, Mutex},
};

use axum::{Form, Json, Router, extract::State, routing};
use common::*;
use musical_sketch_api::{MIGRATOR, config::GoogleConfig};
use openidconnect::{
    Audience, EmptyAdditionalClaims, EndUserEmail, IssuerUrl, JsonWebKeyId, Nonce, PrivateSigningKey, StandardClaims,
    SubjectIdentifier,
    core::{CoreIdToken, CoreIdTokenClaims, CoreJwsSigningAlgorithm, CoreRsaPrivateSigningKey},
};
use serde_json::{Value, json};
use sqlx::PgPool;

/// What the pretend Google says about the person signing in.
#[derive(Clone)]
struct Person {
    subject: &'static str,
    email: &'static str,
    verified: bool,
    nonce: String,
    audience: &'static str,
}

struct Issuer {
    url: String,
    key: String,
    person: Mutex<Option<Person>>,
}

impl Issuer {
    fn key(&self) -> CoreRsaPrivateSigningKey {
        CoreRsaPrivateSigningKey::from_pem(&self.key, Some(JsonWebKeyId::new("test".into()))).unwrap()
    }
}

async fn issuer() -> Arc<Issuer> {
    // Made on the spot so that no private key lives in the repository.
    let output = Command::new("openssl").args(["genrsa", "-traditional", "2048"]).output().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let issuer = Arc::new(Issuer { url, key: String::from_utf8(output.stdout).unwrap(), person: Mutex::default() });
    let app = Router::new()
        .route("/.well-known/openid-configuration", routing::get(metadata))
        .route("/keys", routing::get(keys))
        .route("/token", routing::post(token))
        .with_state(issuer.clone());
    tokio::spawn(async move { axum::serve(listener, app).await });
    issuer
}

async fn metadata(State(issuer): State<Arc<Issuer>>) -> Json<Value> {
    let url = &issuer.url;
    Json(json!({
        "issuer": url, "authorization_endpoint": format!("{url}/authorize"), "token_endpoint": format!("{url}/token"),
        "jwks_uri": format!("{url}/keys"), "response_types_supported": ["code"],
        "subject_types_supported": ["public"], "id_token_signing_alg_values_supported": ["RS256"],
    }))
}

async fn keys(State(issuer): State<Arc<Issuer>>) -> Json<Value> {
    Json(json!({ "keys": [issuer.key().as_verification_key()] }))
}

async fn token(State(issuer): State<Arc<Issuer>>, Form(form): Form<HashMap<String, String>>) -> Json<Value> {
    assert!(form.contains_key("code_verifier"), "PKCE is required");
    let person = issuer.person.lock().unwrap().clone().unwrap();
    let now = chrono::Utc::now();
    let claims = CoreIdTokenClaims::new(
        IssuerUrl::new(issuer.url.clone()).unwrap(),
        vec![Audience::new(person.audience.into())],
        now + chrono::Duration::minutes(5),
        now,
        StandardClaims::new(SubjectIdentifier::new(person.subject.into()))
            .set_email(Some(EndUserEmail::new(person.email.into())))
            .set_email_verified(Some(person.verified)),
        EmptyAdditionalClaims {},
    )
    .set_nonce(Some(Nonce::new(person.nonce)));
    let algorithm = CoreJwsSigningAlgorithm::RsaSsaPkcs1V15Sha256;
    let id_token = CoreIdToken::new(claims, &issuer.key(), algorithm, None, None).unwrap();
    Json(json!({ "access_token": "unused", "token_type": "bearer", "id_token": id_token }))
}

async fn setup(db: PgPool) -> (TestApp, Arc<Issuer>) {
    let issuer = issuer().await;
    let url = issuer.url.clone();
    let app = app_with(db, |c| {
        c.google = Some(GoogleConfig { client_id: "client".into(), client_secret: "secret".into(), issuer: url });
    });
    (app, issuer)
}

/// Walks through the redirects and returns where the browser ends up.
async fn sign_in(client: &mut Client, issuer: &Issuer, person: Person) -> String {
    let (state, nonce) = begin(client).await;
    let nonce = if person.nonce.is_empty() { nonce } else { person.nonce.clone() };
    *issuer.person.lock().unwrap() = Some(Person { nonce, ..person });
    finish(client, &state).await
}

async fn begin(client: &mut Client) -> (String, String) {
    let reply = client.get("/auth/google/start").await;
    let location = reply.headers["location"].to_str().unwrap();
    let query: HashMap<_, _> =
        location.split_once('?').unwrap().1.split('&').filter_map(|p| p.split_once('=')).collect();
    assert_eq!(query["code_challenge_method"], "S256");
    (query["state"].to_owned(), query["nonce"].to_owned())
}

async fn finish(client: &mut Client, state: &str) -> String {
    let reply = client.get(&format!("/auth/google/callback?code=c&state={state}")).await;
    reply.headers["location"].to_str().unwrap().to_owned()
}

fn person(subject: &'static str, email: &'static str) -> Person {
    Person { subject, email, verified: true, nonce: String::new(), audience: "client" }
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn signs_in_and_recognises_the_same_person_later(db: PgPool) {
    let (app, issuer) = setup(db).await;
    let mut client = app.client();
    assert_eq!(sign_in(&mut client, &issuer, person("1", "ana@example.com")).await, "/");
    let first = client.get("/auth/session").await.expect(200)["account"].clone();
    assert_eq!((&first["has_google"], &first["has_password"]), (&json!(true), &json!(false)));
    // The subject identifies them, even after the address changes.
    let mut later = app.client();
    assert_eq!(sign_in(&mut later, &issuer, person("1", "new@example.com")).await, "/");
    assert_eq!(later.get("/auth/session").await.expect(200)["account"]["id"], first["id"]);
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn links_only_what_both_sides_have_verified(db: PgPool) {
    let (app, issuer) = setup(db).await;
    app.user("ana").await;
    let mut client = app.client();
    let unverified = Person { verified: false, ..person("1", "ana@example.com") };
    assert_eq!(sign_in(&mut client, &issuer, unverified).await, "/sign-in?problem=unverified");
    assert_eq!(sign_in(&mut client, &issuer, person("1", "ana@example.com")).await, "/");
    let login = |password: &str| json!({ "email": "ana@example.com", "password": password });
    client.post("/auth/login", login(PASSWORD)).await.expect(200);
    // Another Google account cannot take over the address.
    let mut other = app.client();
    assert_eq!(sign_in(&mut other, &issuer, person("2", "ana@example.com")).await, "/sign-in?problem=other_google");

    // A password set by someone who never proved the address is discarded.
    let planted = json!({ "email": "ben@example.com", "password": PASSWORD, "display_name": "Mallory" });
    client.post("/auth/register", planted).await.expect(202);
    let mut ben = app.client();
    assert_eq!(sign_in(&mut ben, &issuer, person("3", "ben@example.com")).await, "/");
    client
        .post("/auth/login", json!({ "email": "ben@example.com", "password": PASSWORD }))
        .await
        .refused(403, "invalid_credentials");
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn refuses_replayed_stolen_and_forged_answers(db: PgPool) {
    let (app, issuer) = setup(db).await;
    let failed = "/sign-in?problem=google";
    let mut client = app.client();
    let wrong_nonce = Person { nonce: "other".into(), ..person("1", "ana@example.com") };
    assert_eq!(sign_in(&mut client, &issuer, wrong_nonce).await, failed);
    let wrong_audience = Person { audience: "someone-else", ..person("1", "ana@example.com") };
    assert_eq!(sign_in(&mut client, &issuer, wrong_audience).await, failed);
    // A callback opened in a browser that did not start the flow.
    let (state, nonce) = begin(&mut client).await;
    *issuer.person.lock().unwrap() = Some(Person { nonce, ..person("1", "ana@example.com") });
    assert_eq!(finish(&mut app.client(), &state).await, failed);
    let mut replay = client.clone();
    assert_eq!(finish(&mut client, &state).await, "/");
    assert_eq!(finish(&mut replay, &state).await, failed);
}
