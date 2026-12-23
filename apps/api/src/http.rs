// SPDX-License-Identifier: Apache-2.0
use std::time::{Duration, Instant};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, MatchedPath, Request, State},
    http::{HeaderName, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
};
use tower_http::{
    request_id::{MakeRequestUuid, PropagateRequestIdLayer, SetRequestIdLayer},
    timeout::TimeoutLayer,
    trace::TraceLayer,
};
use utoipa::OpenApi;
use utoipa_axum::{router::OpenApiRouter, routes};

use crate::{
    auth::{google, handlers as auth},
    collections, diagrams,
    domain::document::MAX_BYTES,
    error::ApiError,
    jam,
    state::AppState,
};

#[derive(OpenApi)]
#[openapi(
    info(title = "Musical Sketch API", description = "State-changing requests need the header `X-Requested-With: sketch` and, from browsers, the app's own origin.", license(name = "Apache-2.0")),
    servers((url = "/api/v1")),
    components(schemas(diagrams::Sort))
)]
struct ApiDoc;

fn api() -> OpenApiRouter<AppState> {
    OpenApiRouter::with_openapi(ApiDoc::openapi())
        .routes(routes!(auth::register))
        .routes(routes!(auth::verify))
        .routes(routes!(auth::login))
        .routes(routes!(auth::logout))
        .routes(routes!(auth::revoke_others))
        .routes(routes!(auth::current))
        .routes(routes!(auth::request_reset))
        .routes(routes!(auth::reset))
        .routes(routes!(auth::update_profile))
        .routes(routes!(auth::set_preferences))
        .routes(routes!(auth::delete_account))
        .routes(routes!(google::start))
        .routes(routes!(google::callback))
        .routes(routes!(diagrams::mine, diagrams::create))
        .routes(routes!(diagrams::get, diagrams::save, diagrams::delete))
        .routes(routes!(diagrams::set_visibility))
        .routes(routes!(diagrams::versions))
        .routes(routes!(diagrams::version))
        .routes(routes!(diagrams::copy))
        .routes(routes!(diagrams::shared))
        .routes(routes!(diagrams::copy_shared))
        .routes(routes!(diagrams::catalog))
        .routes(routes!(diagrams::bookmarks))
        .routes(routes!(diagrams::add_bookmark, diagrams::remove_bookmark))
        .routes(routes!(collections::mine, collections::create))
        .routes(routes!(collections::rename, collections::delete))
        .routes(routes!(collections::diagrams))
        .routes(routes!(collections::add, collections::remove))
        .routes(routes!(jam::handlers::mine, jam::handlers::create))
        .routes(routes!(jam::handlers::join))
        .routes(routes!(jam::handlers::get))
        .routes(routes!(jam::handlers::document))
        .routes(routes!(jam::handlers::close))
        .routes(routes!(jam::socket::connect))
}

pub fn openapi() -> utoipa::openapi::OpenApi {
    api().into_openapi()
}

/// Cookies are SameSite=Lax; this is the second, independent CSRF defence. A
/// foreign page can neither fake `Origin` nor add the header without a CORS
/// preflight, and we never answer one.
async fn guard_writes(State(state): State<AppState>, request: Request, next: Next) -> Response {
    if !matches!(*request.method(), Method::GET | Method::HEAD | Method::OPTIONS) {
        let headers = request.headers();
        let same_origin = headers.get(header::ORIGIN).is_none_or(|o| o == state.config.public_url.as_str());
        if !same_origin || headers.get("x-requested-with").is_none_or(|v| v != "sketch") {
            return ApiError::Forbidden { code: "forbidden_origin", message: "this request did not come from the app" }
                .into_response();
        }
    }
    next.run(request).await
}

async fn secure_headers(State(state): State<AppState>, request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    let mut set = |name: HeaderName, value| headers.insert(name, HeaderValue::from_static(value));
    set(header::CACHE_CONTROL, "no-store");
    set(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    set(header::REFERRER_POLICY, "no-referrer");
    set(header::CONTENT_SECURITY_POLICY, "default-src 'none'; frame-ancestors 'none'");
    if state.config.secure_cookies() {
        set(header::STRICT_TRANSPORT_SECURITY, "max-age=31536000; includeSubDomains");
    }
    response
}

async fn measure(request: Request, next: Next) -> Response {
    let start = Instant::now();
    let method = request.method().to_string();
    // The route pattern, not the path: paths hold ids and share tokens.
    let route = request.extensions().get::<MatchedPath>().map_or("unmatched", MatchedPath::as_str).to_owned();
    let response = next.run(request).await;
    let status = response.status().as_u16().to_string();
    metrics::counter!("http_requests_total", "method" => method.clone(), "route" => route.clone(), "status" => status)
        .increment(1);
    metrics::histogram!("http_request_duration_seconds", "method" => method, "route" => route)
        .record(start.elapsed().as_secs_f64());
    response
}

async fn ready(State(state): State<AppState>) -> StatusCode {
    match sqlx::query_scalar!("SELECT 1 AS \"one!\"").fetch_one(&state.db).await {
        Ok(_) => StatusCode::OK,
        Err(_) => StatusCode::SERVICE_UNAVAILABLE,
    }
}

pub fn router(state: AppState) -> Router {
    let (routes, document) = api().split_for_parts();
    let request_id = HeaderName::from_static("x-request-id");
    let trace = TraceLayer::new_for_http().make_span_with(|request: &Request| {
        let route = request.extensions().get::<MatchedPath>().map_or("unmatched", MatchedPath::as_str);
        let id = request.headers().get("x-request-id").and_then(|v| v.to_str().ok()).unwrap_or_default();
        tracing::info_span!("request", method = %request.method(), route, id)
    });
    let v1 = routes
        .route("/openapi.json", get(move || async move { Json(document) }))
        .layer(middleware::from_fn_with_state(state.clone(), guard_writes))
        .layer(DefaultBodyLimit::max(MAX_BYTES + 4096))
        .layer(TimeoutLayer::with_status_code(StatusCode::SERVICE_UNAVAILABLE, Duration::from_secs(30)))
        .layer(middleware::from_fn_with_state(state.clone(), secure_headers));
    Router::new()
        .nest("/api/v1", v1)
        .route("/healthz", get(|| async { StatusCode::OK }))
        .route("/readyz", get(ready))
        .route_layer(middleware::from_fn(measure))
        .route_layer(trace)
        .layer(PropagateRequestIdLayer::new(request_id.clone()))
        // Any id sent by the client is replaced by our proxy or here.
        .layer(SetRequestIdLayer::new(request_id, MakeRequestUuid))
        .fallback(|| async { ApiError::NotFound })
        .with_state(state)
}
