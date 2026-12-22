// SPDX-License-Identifier: Apache-2.0
pub mod google;
pub mod handlers;
pub mod password;
pub mod session;

use axum::{
    extract::{ConnectInfo, FromRequestParts},
    http::request::Parts,
};
use base64::{Engine, prelude::BASE64_URL_SAFE_NO_PAD};
use sha2::{Digest, Sha256};
use std::net::{IpAddr, SocketAddr};

use crate::{error::ApiError, state::AppState};

/// A random bearer token. Only its hash is ever stored.
pub struct Token {
    pub secret: String,
    pub hash: Vec<u8>,
}

impl Token {
    pub fn generate() -> anyhow::Result<Self> {
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes).map_err(|e| anyhow::anyhow!("no randomness: {e}"))?;
        let secret = BASE64_URL_SAFE_NO_PAD.encode(bytes);
        let hash = hash_token(&secret);
        Ok(Self { secret, hash })
    }
}

/// Plain SHA-256 is enough: the input has 256 bits of entropy.
pub fn hash_token(secret: &str) -> Vec<u8> {
    Sha256::digest(secret.as_bytes()).to_vec()
}

/// Address of the client, for rate limiting only.
pub struct ClientIp(pub IpAddr);

impl FromRequestParts<AppState> for ClientIp {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let forwarded = state.config.trust_proxy.then(|| {
            // Our proxy appends the address it saw; anything before that is claimed by the client.
            let header = parts.headers.get_all("x-forwarded-for").iter().next_back()?;
            header.to_str().ok()?.rsplit(',').next()?.trim().parse().ok()
        });
        let peer = parts.extensions.get::<ConnectInfo<SocketAddr>>().map(|c| c.0.ip());
        forwarded.flatten().or(peer).map(Self).ok_or_else(|| ApiError::Internal(anyhow::anyhow!("no client address")))
    }
}
