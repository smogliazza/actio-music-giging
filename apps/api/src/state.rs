// SPDX-License-Identifier: Apache-2.0
use std::sync::Arc;

use sqlx::PgPool;
use tokio::sync::Semaphore;
use uuid::Uuid;

use crate::{auth::google::Google, config::Config, jam::hub::Hub, limits::Limits, mail::Mailer};

pub struct Inner {
    pub config: Config,
    pub db: PgPool,
    pub mailer: Arc<Mailer>,
    pub limits: Limits,
    pub hub: Hub,
    pub google: Option<Google>,
    /// Argon2 uses about 19 MB per hash; this bounds memory under a login flood.
    pub hashing: Semaphore,
}

pub type AppState = Arc<Inner>;

pub fn build(config: Config, db: PgPool) -> anyhow::Result<AppState> {
    Ok(Arc::new(Inner {
        mailer: Arc::new(Mailer::new(&config.mail)?),
        limits: Limits::new(config.rate_limit_scale),
        google: config.google.clone().map(|g| Google::new(g, &config.public_url)),
        hub: Hub::new(db.clone()),
        hashing: Semaphore::new(8),
        db,
        config,
    }))
}

impl Inner {
    /// Records a security-relevant action. Never pass secrets as `subject`.
    pub async fn audit(&self, action: &str, user: Option<Uuid>, subject: Option<&str>) {
        let written =
            sqlx::query!("INSERT INTO audit_log (action, user_id, subject) VALUES ($1, $2, $3)", action, user, subject)
                .execute(&self.db)
                .await;
        if let Err(error) = written {
            tracing::error!(%error, action, "could not write audit entry");
        }
    }
}
