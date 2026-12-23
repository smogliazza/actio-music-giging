// SPDX-License-Identifier: Apache-2.0
#![allow(clippy::unwrap_used)]
mod common;
use axum::http::header;
use common::*;
use musical_sketch_api::MIGRATOR;
use serde_json::json;
use sqlx::PgPool;

#[sqlx::test(migrator = "MIGRATOR")]
async fn registration_requires_a_confirmed_address(db: PgPool) {
    let app = app(db);
    let mut client = app.client();
    let account = json!({ "email": " Ana@Example.com ", "password": PASSWORD, "display_name": "Ana" });
    client.post("/auth/register", account).await.expect(202);
    let login = json!({ "email": "ana@example.com", "password": PASSWORD });
    client.post("/auth/login", login.clone()).await.refused(403, "email_unverified");
    // That attempt mailed a second link. Both work until one confirms the address.
    let token = app.token_for("ana@example.com", 2).await;
    client.post("/auth/verify", json!({ "token": token })).await.expect(204);
    client.post("/auth/verify", json!({ "token": token })).await.refused(422, "invalid_token");
    assert_eq!(client.get("/auth/session").await.expect(200)["account"], json!(null));

    let reply = client.post("/auth/login", login).await;
    let cookie = reply.headers[header::SET_COOKIE].to_str().unwrap().to_owned();
    assert!(cookie.contains("HttpOnly") && cookie.contains("SameSite=Lax"), "{cookie}");
    reply.expect(200);
    assert_eq!(client.get("/auth/session").await.expect(200)["account"]["display_name"], "Ana");
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn answers_do_not_reveal_who_has_an_account(db: PgPool) {
    let app = app(db);
    app.user("ana").await;
    let mut client = app.client();
    let again = json!({ "email": "ANA@example.com", "password": "another password", "display_name": "Mallory" });
    client.post("/auth/register", again).await.expect(202);
    assert!(app.mail_to("ana@example.com", 2).await.contains("already have"));
    for email in ["ana@example.com", "nobody@example.com"] {
        let wrong = json!({ "email": email, "password": "another password" });
        client.post("/auth/login", wrong).await.refused(403, "invalid_credentials");
        client.post("/auth/request-reset", json!({ "email": email })).await.expect(202);
    }
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn an_earlier_unconfirmed_registration_gains_nothing(db: PgPool) {
    let app = app(db);
    let mut client = app.client();
    let register = |password: &str| json!({ "email": "ana@example.com", "password": password, "display_name": "x" });
    client.post("/auth/register", register("mallory's password")).await.expect(202);
    let first = app.token_for("ana@example.com", 1).await;
    client.post("/auth/register", register(PASSWORD)).await.expect(202);
    let second = app.token_for("ana@example.com", 2).await;
    client.post("/auth/verify", json!({ "token": first })).await.refused(422, "invalid_token");
    client.post("/auth/verify", json!({ "token": second })).await.expect(204);
    let mallory = json!({ "email": "ana@example.com", "password": "mallory's password" });
    client.post("/auth/login", mallory).await.refused(403, "invalid_credentials");
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn a_reset_replaces_the_password_and_ends_every_session(db: PgPool) {
    let app = app(db);
    let mut old = app.user("ana").await;
    let mut client = app.client();
    client.post("/auth/request-reset", json!({ "email": "ana@example.com" })).await.expect(202);
    let token = app.token_for("ana@example.com", 2).await;
    client.post("/auth/reset", json!({ "token": token, "password": "short" })).await.refused(422, "invalid_password");
    let reset = json!({ "token": token, "password": "a brand new password" });
    client.post("/auth/reset", reset.clone()).await.expect(200);
    client.post("/auth/reset", reset).await.refused(422, "invalid_token");
    client.get("/diagrams").await.expect(200);
    old.get("/diagrams").await.refused(401, "unauthenticated");
    old.post("/auth/login", json!({ "email": "ana@example.com", "password": PASSWORD }))
        .await
        .refused(403, "invalid_credentials");
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn a_verification_link_cannot_reset_a_password(db: PgPool) {
    let app = app(db);
    let mut client = app.client();
    let account = json!({ "email": "ana@example.com", "password": PASSWORD, "display_name": "Ana" });
    client.post("/auth/register", account).await.expect(202);
    let token = app.token_for("ana@example.com", 1).await;
    client.post("/auth/reset", json!({ "token": token, "password": PASSWORD })).await.refused(422, "invalid_token");
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn sessions_can_be_revoked(db: PgPool) {
    let app = app(db);
    let mut phone = app.user("ana").await;
    let mut laptop = app.client();
    laptop.post("/auth/login", json!({ "email": "ana@example.com", "password": PASSWORD })).await.expect(200);
    laptop.post("/auth/revoke-others", json!({})).await.expect(204);
    phone.get("/diagrams").await.refused(401, "unauthenticated");
    // A stolen copy of the cookie is worthless once its owner signs out.
    let mut stolen = laptop.clone();
    laptop.post("/auth/logout", json!({})).await.expect(204);
    stolen.get("/diagrams").await.refused(401, "unauthenticated");
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn deleting_an_account_removes_its_data(db: PgPool) {
    let app = app(db.clone());
    let mut ana = app.user("ana").await;
    let id = ana.save_new("Song").await;
    ana.put(&format!("/diagrams/{id}/visibility"), json!({ "visibility": "public" })).await.expect(200);
    ana.post("/account/delete", json!({ "password": "wrong password" })).await.refused(403, "invalid_credentials");
    ana.post("/account/delete", json!({ "password": PASSWORD })).await.expect(204);
    app.client().get(&format!("/diagrams/{id}")).await.refused(404, "not_found");
    let left: i64 = sqlx::query_scalar(
        "SELECT (SELECT count(*) FROM users) + (SELECT count(*) FROM sessions) + (SELECT count(*) FROM diagram_versions)",
    )
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(left, 0);
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn writes_from_other_sites_are_refused(db: PgPool) {
    let app = app(db);
    let ana = app.user("ana").await;
    let mut foreign = ana.clone();
    foreign.headers.insert(header::ORIGIN, "https://evil.example".parse().unwrap());
    foreign.post("/auth/logout", json!({})).await.refused(403, "forbidden_origin");
    let mut form = ana.clone();
    form.headers.remove("x-requested-with");
    form.post("/auth/logout", json!({})).await.refused(403, "forbidden_origin");
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn guessing_is_rate_limited(db: PgPool) {
    let app = app_with(db, |c| c.rate_limit_scale = 1);
    let mut client = app.client();
    let mut codes = Vec::new();
    for _ in 0..12 {
        let guess = json!({ "email": "ana@example.com", "password": "wrong password" });
        codes.push(client.post("/auth/login", guess).await.code().to_owned());
    }
    assert_eq!(codes.iter().filter(|c| *c == "invalid_credentials").count(), 10);
    assert_eq!(codes.last().unwrap(), "rate_limited");
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn https_deployments_get_hardened_cookies_and_headers(db: PgPool) {
    let app = app_with(db, |c| c.public_url = "https://sketch.example".into());
    let mut client = app.client();
    client.headers.insert(header::ORIGIN, "https://sketch.example".parse().unwrap());
    let account = json!({ "email": "ana@example.com", "password": PASSWORD, "display_name": "Ana" });
    client.post("/auth/register", account).await.expect(202);
    let token = app.token_for("ana@example.com", 1).await;
    client.post("/auth/verify", json!({ "token": token })).await.expect(204);
    let reply = client.post("/auth/login", json!({ "email": "ana@example.com", "password": PASSWORD })).await;
    let cookie = reply.headers[header::SET_COOKIE].to_str().unwrap();
    assert!(cookie.starts_with("__Host-") && cookie.contains("Secure") && cookie.contains("Path=/;"), "{cookie}");
    for name in ["strict-transport-security", "content-security-policy", "x-content-type-options", "x-request-id"] {
        assert!(reply.headers.contains_key(name), "{name}");
    }
    assert_eq!(reply.headers["cache-control"], "no-store");
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn preferences_follow_the_account(db: PgPool) {
    let app = app(db);
    let mut ana = app.user("ana").await;
    assert_eq!(ana.get("/auth/session").await.expect(200)["account"]["preferences"], json!(null));
    let chosen = json!({ "language": "es", "notation": "solfege", "seventh_syllable": "Ti" });
    ana.put("/account/preferences", chosen.clone()).await.expect(204);
    assert_eq!(ana.get("/auth/session").await.expect(200)["account"]["preferences"], chosen);
    let unknown = json!({ "language": "xx", "notation": "solfege", "seventh_syllable": "Ti" });
    ana.put("/account/preferences", unknown).await.refused(422, "invalid_request");
    app.client().put("/account/preferences", chosen).await.refused(401, "unauthenticated");
}
