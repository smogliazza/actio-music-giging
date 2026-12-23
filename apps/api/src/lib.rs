// SPDX-License-Identifier: Apache-2.0
//! Musical Sketch API: a modular monolith. `domain` holds the rules, the
//! other modules adapt them to HTTP, WebSocket and PostgreSQL.
pub mod auth;
pub mod collections;
pub mod config;
pub mod diagrams;
pub mod domain;
pub mod error;
pub mod http;
pub mod jam;
pub mod limits;
pub mod mail;
pub mod state;

pub static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!();

/// Removes what has expired and closes abandoned sessions. Runs every few minutes.
pub async fn housekeeping(state: &state::Inner) -> error::ApiResult<()> {
    state.limits.sweep();
    state.hub.close_abandoned().await?;
    state.hub.evict_idle().await;
    sqlx::query!("DELETE FROM sessions WHERE expires_at < now()").execute(&state.db).await?;
    sqlx::query!("DELETE FROM email_tokens WHERE expires_at < now()").execute(&state.db).await?;
    sqlx::query!("DELETE FROM oauth_flows WHERE expires_at < now()").execute(&state.db).await?;
    sqlx::query!("DELETE FROM jam_sessions WHERE status = 'closed' AND closed_at < now() - interval '7 days'")
        .execute(&state.db)
        .await?;
    sqlx::query!("DELETE FROM users WHERE email_verified_at IS NULL AND created_at < now() - interval '7 days'")
        .execute(&state.db)
        .await?;
    sqlx::query!("DELETE FROM audit_log WHERE at < now() - interval '365 days'").execute(&state.db).await?;
    Ok(())
}
