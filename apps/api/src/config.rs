// SPDX-License-Identifier: Apache-2.0
use std::{env, net::SocketAddr, path::PathBuf, str::FromStr};

use anyhow::{Context, bail};

#[derive(Clone)]
pub struct GoogleConfig {
    pub client_id: String,
    pub client_secret: String,
    /// Overridable so that tests can run against a local issuer.
    pub issuer: String,
}

#[derive(Clone)]
pub enum MailConfig {
    Smtp {
        url: String,
        from: String,
    },
    /// Writes messages to a directory. For development only.
    Directory(PathBuf),
}

#[derive(Clone)]
pub struct Config {
    pub listen: SocketAddr,
    /// Serves /metrics. Kept off the public listener.
    pub metrics_listen: Option<SocketAddr>,
    /// Origin that users see, without a trailing slash.
    pub public_url: String,
    /// Read the client address from X-Forwarded-For. Only safe behind our proxy.
    pub trust_proxy: bool,
    pub google: Option<GoogleConfig>,
    pub mail: MailConfig,
    /// Multiplies every rate limit. 1 in production.
    pub rate_limit_scale: u32,
}

fn optional(name: &str) -> Option<String> {
    env::var(name).ok().filter(|v| !v.trim().is_empty())
}

fn parsed<T: FromStr>(name: &str, default: T) -> anyhow::Result<T>
where
    T::Err: std::error::Error + Send + Sync + 'static,
{
    optional(name).map_or(Ok(default), |v| v.parse().with_context(|| format!("{name} is not valid")))
}

pub fn database_url() -> anyhow::Result<String> {
    optional("DATABASE_URL").context("DATABASE_URL is required")
}

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        let public_url = optional("PUBLIC_URL").context("PUBLIC_URL is required, e.g. https://sketch.example.com")?;
        let public_url = public_url.trim_end_matches('/').to_owned();
        let local = ["http://localhost", "http://127.0.0.1"].iter().any(|p| public_url.starts_with(p));
        if !public_url.starts_with("https://") && !local {
            bail!("PUBLIC_URL must use https outside localhost");
        }
        let mail = match (optional("SMTP_URL"), optional("MAIL_DIRECTORY")) {
            (Some(url), _) => {
                MailConfig::Smtp { url, from: optional("MAIL_FROM").context("MAIL_FROM is required with SMTP_URL")? }
            }
            (None, Some(directory)) if local => MailConfig::Directory(directory.into()),
            (None, Some(_)) => bail!("MAIL_DIRECTORY is for local development; set SMTP_URL"),
            (None, None) => bail!("set SMTP_URL, or MAIL_DIRECTORY for local development"),
        };
        let google = match (optional("GOOGLE_CLIENT_ID"), optional("GOOGLE_CLIENT_SECRET")) {
            (Some(client_id), Some(client_secret)) => {
                Some(GoogleConfig { client_id, client_secret, issuer: "https://accounts.google.com".into() })
            }
            (None, None) => None,
            _ => bail!("set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither"),
        };
        Ok(Self {
            listen: parsed("LISTEN", SocketAddr::from(([127, 0, 0, 1], 8080)))?,
            metrics_listen: optional("METRICS_LISTEN")
                .map(|v| v.parse())
                .transpose()
                .context("METRICS_LISTEN is not valid")?,
            public_url,
            trust_proxy: parsed("TRUST_PROXY", false)?,
            google,
            mail,
            rate_limit_scale: parsed("RATE_LIMIT_SCALE", 1)?,
        })
    }

    pub fn secure_cookies(&self) -> bool {
        self.public_url.starts_with("https://")
    }
}
