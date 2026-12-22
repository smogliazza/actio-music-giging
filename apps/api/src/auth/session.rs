// SPDX-License-Identifier: Apache-2.0
use axum::{extract::FromRequestParts, http::request::Parts};
use axum_extra::extract::cookie::{Cookie, CookieJar, SameSite};
use uuid::Uuid;

use super::{Token, hash_token};
use crate::{
    config::Config,
    error::{ApiError, ApiResult},
    state::{AppState, Inner},
};

const DAYS: i64 = 30;

/// The `__Host-` prefix makes browsers refuse the cookie unless it is Secure,
/// host-only and path-wide. Plain HTTP on localhost cannot use it.
fn cookie_name(config: &Config) -> &'static str {
    if config.secure_cookies() { "__Host-sketch_session" } else { "sketch_session" }
}

pub fn build_cookie(
    config: &Config,
    name: String,
    value: String,
    path: String,
    max_age_seconds: i64,
) -> Cookie<'static> {
    Cookie::build((name, value))
        .path(path)
        .http_only(true)
        .secure(config.secure_cookies())
        .same_site(SameSite::Lax)
        .max_age(time::Duration::seconds(max_age_seconds))
        .build()
}

/// Starts a new session; an existing one is never reused after signing in.
pub async fn create(state: &Inner, user_id: Uuid) -> ApiResult<Cookie<'static>> {
    let token = Token::generate()?;
    sqlx::query!(
        "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))",
        token.hash,
        user_id,
        DAYS as i32
    )
    .execute(&state.db)
    .await?;
    let name = cookie_name(&state.config).to_owned();
    Ok(build_cookie(&state.config, name, token.secret, "/".into(), DAYS * 86_400))
}

pub async fn revoke_current(state: &Inner, jar: &CookieJar) -> ApiResult<Cookie<'static>> {
    let name = cookie_name(&state.config);
    if let Some(cookie) = jar.get(name) {
        sqlx::query!("DELETE FROM sessions WHERE token_hash = $1", hash_token(cookie.value()))
            .execute(&state.db)
            .await?;
    }
    Ok(build_cookie(&state.config, name.into(), String::new(), "/".into(), 0))
}

pub struct CurrentUser {
    pub id: Uuid,
    pub display_name: String,
    pub session_hash: Vec<u8>,
}

pub async fn authenticate(state: &Inner, jar: &CookieJar) -> ApiResult<Option<CurrentUser>> {
    let Some(cookie) = jar.get(cookie_name(&state.config)) else { return Ok(None) };
    let session_hash = hash_token(cookie.value());
    let row = sqlx::query!(
        "SELECT u.id, u.display_name FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.expires_at > now()",
        session_hash
    )
    .fetch_optional(&state.db)
    .await?;
    Ok(row.map(|r| CurrentUser { id: r.id, display_name: r.display_name, session_hash }))
}

impl FromRequestParts<AppState> for CurrentUser {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let jar = CookieJar::from_headers(&parts.headers);
        authenticate(state, &jar).await?.ok_or(ApiError::Unauthenticated)
    }
}

/// For routes that also serve signed-out visitors.
pub struct MaybeUser(pub Option<CurrentUser>);

impl MaybeUser {
    pub fn id(&self) -> Option<Uuid> {
        self.0.as_ref().map(|u| u.id)
    }
}

impl FromRequestParts<AppState> for MaybeUser {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let jar = CookieJar::from_headers(&parts.headers);
        Ok(Self(authenticate(state, &jar).await?))
    }
}
