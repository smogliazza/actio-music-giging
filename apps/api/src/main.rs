// SPDX-License-Identifier: Apache-2.0
use std::{net::SocketAddr, time::Duration};

use anyhow::{Context, bail};
use axum::{Router, routing::get};
use metrics_exporter_prometheus::PrometheusBuilder;
use musical_sketch_api::{MIGRATOR, config, housekeeping, http, state};
use opentelemetry::trace::TracerProvider;
use opentelemetry_otlp::SpanExporter;
use opentelemetry_sdk::{Resource, trace::SdkTracerProvider};
use sqlx::postgres::PgPoolOptions;
use tokio::net::TcpListener;
use tracing_subscriber::{EnvFilter, layer::SubscriberExt, util::SubscriberInitExt};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    match std::env::args().nth(1).as_deref() {
        // Separate so that the serving role needs no right to change the schema.
        Some("migrate") => {
            let db = PgPoolOptions::new().max_connections(1).connect(&config::database_url()?).await?;
            MIGRATOR.run(&db).await?;
            println!("database is up to date");
            Ok(())
        }
        Some("openapi") => {
            println!("{}", http::openapi().to_pretty_json()?);
            Ok(())
        }
        Some("serve") | None => serve().await,
        Some(other) => bail!("unknown command {other}; use serve, migrate or openapi"),
    }
}

async fn serve() -> anyhow::Result<()> {
    let traces = start_logging()?;
    let config = config::Config::from_env()?;
    let db = PgPoolOptions::new()
        .max_connections(20)
        .acquire_timeout(Duration::from_secs(5))
        .connect(&config::database_url()?)
        .await
        .context("cannot reach the database")?;
    let (listen, metrics_listen) = (config.listen, config.metrics_listen);
    let state = state::build(config, db)?;

    if let Some(address) = metrics_listen {
        let handle = PrometheusBuilder::new()
            .set_buckets(&[0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0])?
            .install_recorder()?;
        let app = Router::new().route("/metrics", get(move || async move { handle.render() }));
        let listener = TcpListener::bind(address).await?;
        tokio::spawn(async move { axum::serve(listener, app).await });
    }

    let maintained = state.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(300));
        loop {
            tick.tick().await;
            if let Err(error) = housekeeping(&maintained).await {
                tracing::warn!(?error, "housekeeping failed");
            }
        }
    });

    let listener = TcpListener::bind(listen).await?;
    tracing::info!(%listen, "ready");
    axum::serve(listener, http::router(state).into_make_service_with_connect_info::<SocketAddr>())
        .with_graceful_shutdown(async {
            let mut terminate = match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
                Ok(signal) => signal,
                Err(error) => return tracing::error!(%error, "cannot listen for SIGTERM"),
            };
            tokio::select! {
                _ = terminate.recv() => {},
                _ = tokio::signal::ctrl_c() => {},
            }
        })
        .await?;
    if let Some(traces) = traces {
        traces.shutdown().context("could not send the last traces")?;
    }
    Ok(())
}

/// JSON logs always. Traces too, when an OpenTelemetry collector is configured.
fn start_logging() -> anyhow::Result<Option<SdkTracerProvider>> {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    let registry = tracing_subscriber::registry().with(filter).with(tracing_subscriber::fmt::layer().json());
    if std::env::var("OTEL_EXPORTER_OTLP_ENDPOINT").unwrap_or_default().is_empty() {
        registry.init();
        return Ok(None);
    }
    // The exporter reads its address and sampling from the standard OTEL_* variables.
    let exporter = SpanExporter::builder().with_http().build()?;
    let provider = SdkTracerProvider::builder()
        .with_resource(Resource::builder().with_service_name("musical-sketch-api").build())
        .with_batch_exporter(exporter)
        .build();
    registry.with(tracing_opentelemetry::layer().with_tracer(provider.tracer("musical-sketch-api"))).init();
    Ok(Some(provider))
}
