// SPDX-License-Identifier: Apache-2.0
use anyhow::Context;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor, message::Mailbox};

use crate::config::MailConfig;

pub enum Mailer {
    Smtp { transport: Box<AsyncSmtpTransport<Tokio1Executor>>, from: Mailbox },
    Directory(std::path::PathBuf),
}

pub struct Mail {
    pub to: String,
    pub subject: &'static str,
    pub body: String,
}

impl Mailer {
    pub fn new(config: &MailConfig) -> anyhow::Result<Self> {
        Ok(match config {
            MailConfig::Smtp { url, from } => Self::Smtp {
                transport: Box::new(AsyncSmtpTransport::<Tokio1Executor>::from_url(url).context("SMTP_URL")?.build()),
                from: from.parse().context("MAIL_FROM")?,
            },
            MailConfig::Directory(path) => Self::Directory(path.clone()),
        })
    }

    async fn deliver(&self, mail: Mail) -> anyhow::Result<()> {
        match self {
            Self::Smtp { transport, from } => {
                let message =
                    Message::builder().from(from.clone()).to(mail.to.parse()?).subject(mail.subject).body(mail.body)?;
                transport.send(message).await?;
            }
            Self::Directory(path) => {
                tokio::fs::create_dir_all(path).await?;
                let name = format!("{}-{}.txt", chrono::Utc::now().timestamp_micros(), uuid::Uuid::new_v4());
                let text = format!("To: {}\nSubject: {}\n\n{}", mail.to, mail.subject, mail.body);
                tokio::fs::write(path.join(name), text).await?;
            }
        }
        Ok(())
    }

    /// Sends in the background: response time must not reveal whether an
    /// address has an account, and a slow mail server must not hold a request.
    pub fn send(self: &std::sync::Arc<Self>, mail: Mail) {
        let mailer = self.clone();
        tokio::spawn(async move {
            if let Err(error) = mailer.deliver(mail).await {
                // The body holds a token, so only the failure is logged.
                tracing::error!(%error, "could not send mail");
            }
        });
    }
}
