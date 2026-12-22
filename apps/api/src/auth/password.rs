// SPDX-License-Identifier: Apache-2.0
//! Argon2id with the crate's defaults (19 MiB, 2 passes), which match OWASP guidance.
use std::sync::LazyLock;

use anyhow::anyhow;
use argon2::{Argon2, PasswordHasher, PasswordVerifier};

use crate::{error::ApiResult, state::Inner};

fn hash_now(password: &str) -> anyhow::Result<String> {
    let hash = Argon2::default().hash_password(password.as_bytes()).map_err(|e| anyhow!("{e}"))?;
    Ok(hash.to_string())
}

/// Checked when an account does not exist, so that both cases take the same time.
static DECOY: LazyLock<String> = LazyLock::new(|| hash_now("decoy").unwrap_or_default());

pub async fn hash(state: &Inner, password: String) -> ApiResult<String> {
    let _permit = state.hashing.acquire().await.map_err(|e| anyhow!(e))?;
    Ok(tokio::task::spawn_blocking(move || hash_now(&password)).await.map_err(|e| anyhow!(e))??)
}

pub async fn verify(state: &Inner, password: String, stored: Option<String>) -> ApiResult<bool> {
    let _permit = state.hashing.acquire().await.map_err(|e| anyhow!(e))?;
    let check = move || {
        let known = stored.is_some();
        let text = stored.unwrap_or_else(|| DECOY.clone());
        let matches = Argon2::default().verify_password(password.as_bytes(), text.as_str()).is_ok();
        known && matches
    };
    Ok(tokio::task::spawn_blocking(check).await.map_err(|e| anyhow!(e))?)
}
