// SPDX-License-Identifier: Apache-2.0
use axum::{Json, extract::State, http::StatusCode};
use axum_extra::extract::cookie::CookieJar;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use super::{ClientIp, Token, hash_token, password, session};
use crate::{
    error::{ApiError, ApiResult, Body},
    limits::Key,
    mail::Mail,
    state::{AppState, Inner},
};
use session::{CurrentUser, MaybeUser};

#[derive(Serialize, ToSchema)]
pub struct Account {
    pub id: Uuid,
    pub email: String,
    pub display_name: String,
    pub has_password: bool,
    pub has_google: bool,
    /// Absent until first saved.
    pub preferences: Option<Preferences>,
}

/// How this person reads music. Sound settings stay on each device.
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Preferences {
    pub language: Language,
    pub notation: Notation,
    pub seventh_syllable: SeventhSyllable,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    En,
    Es,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum Notation {
    American,
    Nashville,
    Roman,
    Solfege,
}

#[derive(Serialize, Deserialize, ToSchema)]
pub enum SeventhSyllable {
    Si,
    Ti,
}

#[derive(Serialize, ToSchema)]
pub struct SessionInfo {
    /// Absent when signed out.
    pub account: Option<Account>,
    /// Whether this server has Google sign-in configured.
    pub google_enabled: bool,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Registration {
    pub email: String,
    #[schema(min_length = 10, max_length = 128)]
    pub password: String,
    #[schema(min_length = 1, max_length = 80)]
    pub display_name: String,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Credentials {
    pub email: String,
    pub password: String,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct EmailRequest {
    pub email: String,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct TokenRequest {
    pub token: String,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PasswordReset {
    pub token: String,
    #[schema(min_length = 10, max_length = 128)]
    pub password: String,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct AccountDeletion {
    /// Required when the account has a password.
    pub password: Option<String>,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ProfileUpdate {
    #[schema(min_length = 1, max_length = 80)]
    pub display_name: String,
}

pub fn clean_name(name: &str, max: usize) -> ApiResult<String> {
    let name = name.trim();
    let length = name.chars().count();
    if length == 0 || length > max || name.chars().any(char::is_control) {
        return Err(ApiError::invalid("invalid_name", format!("the name must have 1 to {max} characters")));
    }
    Ok(name.to_owned())
}

/// Syntax only; the verification mail proves that the address works.
fn clean_email(email: &str) -> ApiResult<String> {
    let email = email.trim();
    let valid = email.len() <= 254
        && email.parse::<lettre::Address>().is_ok()
        && email.rsplit_once('@').is_some_and(|(_, domain)| domain.contains('.'));
    if valid {
        Ok(email.to_lowercase())
    } else {
        Err(ApiError::invalid("invalid_email", "that is not a valid email address"))
    }
}

fn check_password(password: &str) -> ApiResult<()> {
    if (10..=128).contains(&password.chars().count()) {
        Ok(())
    } else {
        Err(ApiError::invalid("invalid_password", "the password must have 10 to 128 characters"))
    }
}

/// The token travels in the URL fragment, which browsers do not send to
/// servers, so it stays out of access logs and Referer headers.
async fn mail_link(state: &Inner, user_id: Uuid, email: String, reset: bool) -> ApiResult<()> {
    let token = Token::generate()?;
    let (purpose, minutes, page, subject, text) = if reset {
        (
            "reset",
            30,
            "reset-password",
            "Reset your Musical Sketch password",
            "Choose a new password with this link. It works once, for 30 minutes. If you did not ask for it, ignore this message.",
        )
    } else {
        (
            "verify",
            24 * 60,
            "verify",
            "Confirm your Musical Sketch account",
            "Confirm your email address with this link. It works once, for 24 hours. If you did not create an account, ignore this message.",
        )
    };
    sqlx::query!(
        "INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at) VALUES ($1, $2, $3, now() + make_interval(mins => $4))",
        token.hash,
        user_id,
        purpose,
        minutes
    )
    .execute(&state.db)
    .await?;
    let link = format!("{}/{page}#{}", state.config.public_url, token.secret);
    state.mailer.send(Mail { to: email, subject, body: format!("{text}\n\n{link}\n") });
    Ok(())
}

/// Consumes a mailed token. A second use finds nothing.
async fn redeem(state: &Inner, token: &str, purpose: &str) -> ApiResult<Uuid> {
    sqlx::query_scalar!(
        "DELETE FROM email_tokens WHERE token_hash = $1 AND purpose = $2 AND expires_at > now() RETURNING user_id",
        hash_token(token),
        purpose
    )
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| ApiError::invalid("invalid_token", "this link is no longer valid"))
}

async fn account(state: &Inner, id: Uuid) -> ApiResult<Account> {
    let row = sqlx::query!("SELECT email, display_name, password_hash IS NOT NULL AS \"has_password!\", google_subject IS NOT NULL AS \"has_google!\", preferences FROM users WHERE id = $1", id)
        .fetch_one(&state.db)
        .await?;
    Ok(Account {
        id,
        email: row.email,
        display_name: row.display_name,
        has_password: row.has_password,
        has_google: row.has_google,
        // Values from an older version that no longer parse count as never saved.
        preferences: row.preferences.and_then(|p| serde_json::from_value(p).ok()),
    })
}

/// Create an account
///
/// Always answers 202, whether or not the address is already registered. The
/// owner of the address receives the appropriate mail.
#[utoipa::path(post, path = "/auth/register", tag = "auth", request_body = Registration, responses((status = 202), (status = 422, body = crate::error::ErrorBody)))]
pub async fn register(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Body(input): Body<Registration>,
) -> ApiResult<StatusCode> {
    state.limits.auth.check(Key::Ip(ip))?;
    let email = clean_email(&input.email)?;
    let name = clean_name(&input.display_name, 80)?;
    check_password(&input.password)?;
    state.limits.mail.check(Key::Email(email.clone()))?;
    let hash = password::hash(&state, input.password).await?;
    let id = Uuid::new_v4();
    // An unconfirmed registration can be replaced: whoever confirms the address wins.
    let created = sqlx::query_scalar!(
        "INSERT INTO users (id, email, display_name, password_hash) VALUES ($1, $2, $3, $4)
         ON CONFLICT (lower(email)) DO UPDATE SET display_name = excluded.display_name, password_hash = excluded.password_hash
         WHERE users.email_verified_at IS NULL RETURNING id",
        id,
        email,
        name,
        hash
    )
    .fetch_optional(&state.db)
    .await?;
    if let Some(user_id) = created {
        // Links mailed for an earlier attempt would confirm someone else's password.
        sqlx::query!("DELETE FROM email_tokens WHERE user_id = $1", user_id).execute(&state.db).await?;
        mail_link(&state, user_id, email, false).await?;
        state.audit("account.register", Some(user_id), None).await;
    } else {
        let body = format!(
            "Someone tried to create an account with this address, which already has one. Sign in or reset your password here:\n\n{}/sign-in\n",
            state.config.public_url
        );
        state.mailer.send(Mail { to: email, subject: "You already have a Musical Sketch account", body });
    }
    Ok(StatusCode::ACCEPTED)
}

/// Confirm an email address
///
/// Does not sign in. Someone else may have registered this address with their
/// own password; making the owner enter theirs keeps that person out.
#[utoipa::path(post, path = "/auth/verify", tag = "auth", request_body = TokenRequest, responses((status = 204), (status = 422, body = crate::error::ErrorBody)))]
pub async fn verify(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Body(input): Body<TokenRequest>,
) -> ApiResult<StatusCode> {
    state.limits.auth.check(Key::Ip(ip))?;
    let user_id = redeem(&state, &input.token, "verify").await?;
    sqlx::query!("UPDATE users SET email_verified_at = coalesce(email_verified_at, now()) WHERE id = $1", user_id)
        .execute(&state.db)
        .await?;
    state.audit("account.verify", Some(user_id), None).await;
    Ok(StatusCode::NO_CONTENT)
}

/// Sign in with email and password
#[utoipa::path(post, path = "/auth/login", tag = "auth", request_body = Credentials, responses((status = 200, body = Account), (status = 403, body = crate::error::ErrorBody)))]
pub async fn login(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    jar: CookieJar,
    Body(input): Body<Credentials>,
) -> ApiResult<(CookieJar, Json<Account>)> {
    state.limits.auth.check(Key::Ip(ip))?;
    let email = input.email.trim().to_lowercase();
    state.limits.login_email.check(Key::Email(email.clone()))?;
    let user = sqlx::query!("SELECT id, email, password_hash, email_verified_at IS NOT NULL AS \"verified!\" FROM users WHERE lower(email) = $1", email)
        .fetch_optional(&state.db)
        .await?;
    let stored = user.as_ref().and_then(|u| u.password_hash.clone());
    let correct = password::verify(&state, input.password, stored).await?;
    let user = match user {
        Some(user) if correct => user,
        other => {
            state.audit("session.rejected", other.map(|u| u.id), None).await;
            return Err(ApiError::Forbidden {
                code: "invalid_credentials",
                message: "the email or password is not correct",
            });
        }
    };
    if !user.verified {
        // Only reachable with the right password, so it reveals nothing new.
        if state.limits.mail.check(Key::Email(email)).is_ok() {
            mail_link(&state, user.id, user.email, false).await?;
        }
        return Err(ApiError::Forbidden {
            code: "email_unverified",
            message: "confirm your email address first; we have sent you a new link",
        });
    }
    state.audit("session.create", Some(user.id), None).await;
    let cookie = session::create(&state, user.id).await?;
    Ok((jar.add(cookie), Json(account(&state, user.id).await?)))
}

/// Sign out
#[utoipa::path(post, path = "/auth/logout", tag = "auth", responses((status = 204)))]
pub async fn logout(State(state): State<AppState>, jar: CookieJar) -> ApiResult<(CookieJar, StatusCode)> {
    let cookie = session::revoke_current(&state, &jar).await?;
    Ok((jar.add(cookie), StatusCode::NO_CONTENT))
}

/// Sign out everywhere else
#[utoipa::path(post, path = "/auth/revoke-others", tag = "auth", responses((status = 204), (status = 401, body = crate::error::ErrorBody)))]
pub async fn revoke_others(State(state): State<AppState>, user: CurrentUser) -> ApiResult<StatusCode> {
    sqlx::query!("DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2", user.id, user.session_hash)
        .execute(&state.db)
        .await?;
    state.audit("session.revoke_others", Some(user.id), None).await;
    Ok(StatusCode::NO_CONTENT)
}

/// Current session
#[utoipa::path(get, path = "/auth/session", tag = "auth", responses((status = 200, body = SessionInfo)))]
pub async fn current(State(state): State<AppState>, user: MaybeUser) -> ApiResult<Json<SessionInfo>> {
    let account = match user.id() {
        Some(id) => Some(account(&state, id).await?),
        None => None,
    };
    Ok(Json(SessionInfo { account, google_enabled: state.google.is_some() }))
}

/// Ask for a password reset link
///
/// Always answers 202.
#[utoipa::path(post, path = "/auth/request-reset", tag = "auth", request_body = EmailRequest, responses((status = 202)))]
pub async fn request_reset(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Body(input): Body<EmailRequest>,
) -> ApiResult<StatusCode> {
    state.limits.auth.check(Key::Ip(ip))?;
    let email = clean_email(&input.email)?;
    state.limits.mail.check(Key::Email(email.clone()))?;
    let user = sqlx::query!("SELECT id FROM users WHERE lower(email) = $1", email).fetch_optional(&state.db).await?;
    if let Some(user) = user {
        mail_link(&state, user.id, email, true).await?;
    }
    Ok(StatusCode::ACCEPTED)
}

/// Set a new password and sign out every session
#[utoipa::path(post, path = "/auth/reset", tag = "auth", request_body = PasswordReset, responses((status = 200, body = Account), (status = 422, body = crate::error::ErrorBody)))]
pub async fn reset(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    jar: CookieJar,
    Body(input): Body<PasswordReset>,
) -> ApiResult<(CookieJar, Json<Account>)> {
    state.limits.auth.check(Key::Ip(ip))?;
    check_password(&input.password)?;
    let user_id = redeem(&state, &input.token, "reset").await?;
    let hash = password::hash(&state, input.password).await?;
    let mut tx = state.db.begin().await?;
    // Receiving the mail also proves the address.
    sqlx::query!(
        "UPDATE users SET password_hash = $2, email_verified_at = coalesce(email_verified_at, now()) WHERE id = $1",
        user_id,
        hash
    )
    .execute(&mut *tx)
    .await?;
    sqlx::query!("DELETE FROM sessions WHERE user_id = $1", user_id).execute(&mut *tx).await?;
    sqlx::query!("DELETE FROM email_tokens WHERE user_id = $1", user_id).execute(&mut *tx).await?;
    tx.commit().await?;
    state.audit("account.password_reset", Some(user_id), None).await;
    let cookie = session::create(&state, user_id).await?;
    Ok((jar.add(cookie), Json(account(&state, user_id).await?)))
}

/// Change the display name
#[utoipa::path(patch, path = "/account", tag = "account", request_body = ProfileUpdate, responses((status = 200, body = Account)))]
pub async fn update_profile(
    State(state): State<AppState>,
    user: CurrentUser,
    Body(input): Body<ProfileUpdate>,
) -> ApiResult<Json<Account>> {
    let name = clean_name(&input.display_name, 80)?;
    sqlx::query!("UPDATE users SET display_name = $2 WHERE id = $1", user.id, name).execute(&state.db).await?;
    Ok(Json(account(&state, user.id).await?))
}

/// Save display preferences
#[utoipa::path(put, path = "/account/preferences", tag = "account", request_body = Preferences, responses((status = 204), (status = 422, body = crate::error::ErrorBody)))]
pub async fn set_preferences(
    State(state): State<AppState>,
    user: CurrentUser,
    Body(input): Body<Preferences>,
) -> ApiResult<StatusCode> {
    state.limits.write.check(Key::User(user.id))?;
    let value = serde_json::to_value(input).map_err(|e| ApiError::Internal(e.into()))?;
    sqlx::query!("UPDATE users SET preferences = $2 WHERE id = $1", user.id, value).execute(&state.db).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Delete the account with all its diagrams, revisions and sessions
#[utoipa::path(post, path = "/account/delete", tag = "account", request_body = AccountDeletion, responses((status = 204), (status = 403, body = crate::error::ErrorBody)))]
pub async fn delete_account(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    user: CurrentUser,
    jar: CookieJar,
    Body(input): Body<AccountDeletion>,
) -> ApiResult<(CookieJar, StatusCode)> {
    state.limits.auth.check(Key::Ip(ip))?;
    let stored =
        sqlx::query_scalar!("SELECT password_hash FROM users WHERE id = $1", user.id).fetch_one(&state.db).await?;
    if stored.is_some() && !password::verify(&state, input.password.unwrap_or_default(), stored).await? {
        return Err(ApiError::Forbidden { code: "invalid_credentials", message: "the password is not correct" });
    }
    let sessions =
        sqlx::query_scalar!("SELECT id FROM jam_sessions WHERE director_id = $1 AND status = 'active'", user.id)
            .fetch_all(&state.db)
            .await?;
    let cookie = session::revoke_current(&state, &jar).await?;
    sqlx::query!("DELETE FROM users WHERE id = $1", user.id).execute(&state.db).await?;
    for id in sessions {
        state.hub.disconnect(id).await;
    }
    state.audit("account.delete", Some(user.id), None).await;
    Ok((jar.add(cookie), StatusCode::NO_CONTENT))
}
