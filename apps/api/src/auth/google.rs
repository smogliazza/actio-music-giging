// SPDX-License-Identifier: Apache-2.0
//! Google sign-in. The `openidconnect` crate performs discovery and checks the
//! signature, issuer, audience, expiry and nonce of the ID token.
use anyhow::Context;
use axum::{extract::State, response::Redirect};
use axum_extra::extract::cookie::CookieJar;
use openidconnect::{
    AuthenticationFlow, AuthorizationCode, ClientId, ClientSecret, CsrfToken, EndpointMaybeSet, EndpointNotSet,
    EndpointSet, IssuerUrl, Nonce, PkceCodeChallenge, PkceCodeVerifier, RedirectUrl, Scope, TokenResponse,
    core::{CoreClient, CoreProviderMetadata, CoreResponseType},
};
use serde::Deserialize;
use tokio::sync::OnceCell;
use uuid::Uuid;

use super::{ClientIp, hash_token, session};
use crate::{
    config::GoogleConfig,
    error::{ApiResult, Query},
    limits::Key,
    state::{AppState, Inner},
};

type Client =
    CoreClient<EndpointSet, EndpointNotSet, EndpointNotSet, EndpointNotSet, EndpointMaybeSet, EndpointMaybeSet>;

pub struct Google {
    config: GoogleConfig,
    redirect: String,
    /// Discovered on first use, so that the API starts without reaching Google.
    client: OnceCell<(Client, openidconnect::reqwest::Client)>,
}

const FLOW_COOKIE: &str = "sketch_oauth";
const FLOW_PATH: &str = "/api/v1/auth/google";

impl Google {
    pub fn new(config: GoogleConfig, public_url: &str) -> Self {
        Self { config, redirect: format!("{public_url}{FLOW_PATH}/callback"), client: OnceCell::new() }
    }

    async fn client(&self) -> anyhow::Result<&(Client, openidconnect::reqwest::Client)> {
        self.client
            .get_or_try_init(|| async {
                // Following redirects here would allow server-side request forgery.
                let http = openidconnect::reqwest::ClientBuilder::new()
                    .redirect(openidconnect::reqwest::redirect::Policy::none())
                    .timeout(std::time::Duration::from_secs(10))
                    .build()?;
                let issuer = IssuerUrl::new(self.config.issuer.clone())?;
                let metadata = CoreProviderMetadata::discover_async(issuer, &http).await.context("Google discovery")?;
                let client = CoreClient::from_provider_metadata(
                    metadata,
                    ClientId::new(self.config.client_id.clone()),
                    Some(ClientSecret::new(self.config.client_secret.clone())),
                )
                .set_redirect_uri(RedirectUrl::new(self.redirect.clone())?);
                anyhow::Ok((client, http))
            })
            .await
    }
}

/// Begin Google sign-in
#[utoipa::path(get, path = "/auth/google/start", tag = "auth", responses((status = 303, description = "Redirect to Google")))]
pub async fn start(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    jar: CookieJar,
) -> ApiResult<(CookieJar, Redirect)> {
    state.limits.auth.check(Key::Ip(ip))?;
    let google = state.google.as_ref().ok_or(crate::error::ApiError::NotFound)?;
    let (client, _) = google.client().await?;
    let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
    let (url, csrf, nonce) = client
        .authorize_url(
            AuthenticationFlow::<CoreResponseType>::AuthorizationCode,
            CsrfToken::new_random,
            Nonce::new_random,
        )
        .add_scope(Scope::new("email".into()))
        .add_scope(Scope::new("profile".into()))
        .set_pkce_challenge(challenge)
        .url();
    sqlx::query!(
        "INSERT INTO oauth_flows (state_hash, nonce, pkce_verifier, expires_at) VALUES ($1, $2, $3, now() + interval '10 minutes')",
        hash_token(csrf.secret()),
        nonce.secret(),
        verifier.secret()
    )
    .execute(&state.db)
    .await?;
    // Ties the flow to this browser: a stolen callback URL is useless elsewhere.
    let cookie = session::build_cookie(&state.config, FLOW_COOKIE.into(), csrf.secret().clone(), FLOW_PATH.into(), 600);
    Ok((jar.add(cookie), Redirect::to(url.as_str())))
}

#[derive(Deserialize)]
pub struct Callback {
    code: Option<String>,
    state: Option<String>,
}

/// Finish Google sign-in
#[utoipa::path(get, path = "/auth/google/callback", tag = "auth", responses((status = 303, description = "Redirect to the app")))]
pub async fn callback(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    jar: CookieJar,
    Query(query): Query<Callback>,
) -> ApiResult<(CookieJar, Redirect)> {
    state.limits.auth.check(Key::Ip(ip))?;
    let bound = jar.get(FLOW_COOKIE).map(|c| c.value().to_owned());
    let jar = jar.add(session::build_cookie(&state.config, FLOW_COOKIE.into(), String::new(), FLOW_PATH.into(), 0));
    match finish(&state, bound, query).await {
        Ok(Outcome::SignedIn(user_id)) => {
            state.audit("session.create_google", Some(user_id), None).await;
            Ok((jar.add(session::create(&state, user_id).await?), Redirect::to("/")))
        }
        Ok(Outcome::Refused(reason)) => Ok((jar, Redirect::to(&format!("/sign-in?problem={reason}")))),
        Err(error) => {
            tracing::warn!(error = ?error, "Google sign-in failed");
            Ok((jar, Redirect::to("/sign-in?problem=google")))
        }
    }
}

enum Outcome {
    SignedIn(Uuid),
    Refused(&'static str),
}

async fn finish(state: &Inner, bound: Option<String>, query: Callback) -> anyhow::Result<Outcome> {
    let google = state.google.as_ref().context("not configured")?;
    let (Some(code), Some(returned)) = (query.code, query.state) else { return Ok(Outcome::Refused("cancelled")) };
    // Compared as hashes, so timing reveals nothing about the secret.
    anyhow::ensure!(
        bound.is_some_and(|b| hash_token(&b) == hash_token(&returned)),
        "state does not belong to this browser"
    );
    let flow = sqlx::query!(
        "DELETE FROM oauth_flows WHERE state_hash = $1 AND expires_at > now() RETURNING nonce, pkce_verifier",
        hash_token(&returned)
    )
    .fetch_optional(&state.db)
    .await?
    .context("unknown or expired flow")?;

    let (client, http) = google.client().await?;
    let response = client
        .exchange_code(AuthorizationCode::new(code))?
        .set_pkce_verifier(PkceCodeVerifier::new(flow.pkce_verifier))
        .request_async(http)
        .await
        .context("code exchange")?;
    let token = response.id_token().context("no ID token")?;
    let claims = token.claims(&client.id_token_verifier(), &Nonce::new(flow.nonce)).context("ID token")?;

    let subject = claims.subject().as_str();
    let verified = claims.email_verified().unwrap_or(false);
    let Some(email) = claims.email().filter(|_| verified).map(|e| e.as_str().to_lowercase()) else {
        return Ok(Outcome::Refused("unverified"));
    };
    let name = claims.name().and_then(|n| n.get(None)).map_or("", |n| n.as_str());
    let name: String = name.chars().filter(|c| !c.is_control()).take(80).collect();
    let name = if name.trim().is_empty() { "Musician".to_owned() } else { name.trim().to_owned() };

    if let Some(id) =
        sqlx::query_scalar!("SELECT id FROM users WHERE google_subject = $1", subject).fetch_optional(&state.db).await?
    {
        return Ok(Outcome::SignedIn(id));
    }
    // A verified password account is linked. An unverified one was never proven to belong
    // to this person, so its password is discarded along with whatever set it.
    let id = sqlx::query_scalar!(
        "INSERT INTO users (id, email, display_name, google_subject, email_verified_at) VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (lower(email)) DO UPDATE SET
           google_subject = excluded.google_subject,
           password_hash = CASE WHEN users.email_verified_at IS NULL THEN NULL ELSE users.password_hash END,
           display_name = CASE WHEN users.email_verified_at IS NULL THEN excluded.display_name ELSE users.display_name END,
           email_verified_at = coalesce(users.email_verified_at, now())
         WHERE users.google_subject IS NULL
         RETURNING id",
        Uuid::new_v4(),
        email,
        name,
        subject
    )
    .fetch_optional(&state.db)
    .await?;
    if let Some(id) = id {
        sqlx::query!("DELETE FROM email_tokens WHERE user_id = $1 AND purpose = 'verify'", id)
            .execute(&state.db)
            .await?;
    }
    Ok(id.map_or(Outcome::Refused("other_google"), Outcome::SignedIn))
}
