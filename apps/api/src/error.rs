// SPDX-License-Identifier: Apache-2.0
use axum::{
    Json,
    extract::{
        FromRequest, FromRequestParts, Request,
        rejection::{JsonRejection, PathRejection, QueryRejection},
    },
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::{Serialize, de::DeserializeOwned};
use utoipa::ToSchema;

use crate::domain::document::DocumentError;

/// Every failed request has this shape.
#[derive(Serialize, ToSchema)]
pub struct ErrorBody {
    pub error: ErrorDetail,
}

#[derive(Serialize, ToSchema)]
pub struct ErrorDetail {
    /// Stable, machine-readable reason.
    #[schema(example = "not_found")]
    pub code: String,
    pub message: String,
    /// Set on `revision_conflict`: the revision the server holds now.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_revision: Option<i32>,
}

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    /// Also returned for things the caller may not know exist.
    #[error("not found")]
    NotFound,
    #[error("sign in to continue")]
    Unauthenticated,
    #[error("{message}")]
    Forbidden { code: &'static str, message: &'static str },
    #[error("{message}")]
    Invalid { code: &'static str, message: String },
    #[error("the diagram has changed since the revision you started from")]
    RevisionConflict { current: i32 },
    #[error("{message}")]
    Conflict { code: &'static str, message: &'static str },
    #[error("too many requests; try again in a moment")]
    RateLimited,
    #[error("the request is too large")]
    TooLarge,
    #[error("internal error")]
    Internal(#[source] anyhow::Error),
}

pub type ApiResult<T> = Result<T, ApiError>;

impl ApiError {
    pub fn invalid(code: &'static str, message: impl Into<String>) -> Self {
        Self::Invalid { code, message: message.into() }
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(error: sqlx::Error) -> Self {
        match error {
            sqlx::Error::RowNotFound => Self::NotFound,
            other => Self::Internal(other.into()),
        }
    }
}

impl From<anyhow::Error> for ApiError {
    fn from(error: anyhow::Error) -> Self {
        Self::Internal(error)
    }
}

impl From<DocumentError> for ApiError {
    fn from(error: DocumentError) -> Self {
        Self::invalid("invalid_document", error.to_string())
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, code, current_revision) = match &self {
            Self::NotFound => (StatusCode::NOT_FOUND, "not_found", None),
            Self::Unauthenticated => (StatusCode::UNAUTHORIZED, "unauthenticated", None),
            Self::Forbidden { code, .. } => (StatusCode::FORBIDDEN, *code, None),
            Self::Invalid { code, .. } => (StatusCode::UNPROCESSABLE_ENTITY, *code, None),
            Self::RevisionConflict { current } => (StatusCode::CONFLICT, "revision_conflict", Some(*current)),
            Self::Conflict { code, .. } => (StatusCode::CONFLICT, *code, None),
            Self::RateLimited => (StatusCode::TOO_MANY_REQUESTS, "rate_limited", None),
            Self::TooLarge => (StatusCode::PAYLOAD_TOO_LARGE, "too_large", None),
            Self::Internal(source) => {
                // Details go to the log, never to the client.
                tracing::error!(error = ?source, "request failed");
                (StatusCode::INTERNAL_SERVER_ERROR, "internal", None)
            }
        };
        let detail = ErrorDetail { code: code.into(), message: self.to_string(), current_revision };
        (status, Json(ErrorBody { error: detail })).into_response()
    }
}

/// `axum::Json` with failures in our error envelope.
pub struct Body<T>(pub T);

impl<S: Send + Sync, T: DeserializeOwned> FromRequest<S> for Body<T> {
    type Rejection = ApiError;
    async fn from_request(request: Request, state: &S) -> Result<Self, Self::Rejection> {
        match Json::<T>::from_request(request, state).await {
            Ok(Json(value)) => Ok(Self(value)),
            Err(JsonRejection::BytesRejection(_)) => Err(ApiError::TooLarge),
            Err(rejection) => Err(ApiError::invalid("invalid_request", rejection.body_text())),
        }
    }
}

/// `axum::extract::Path`. An id that cannot exist is simply not found.
#[derive(FromRequestParts)]
#[from_request(via(axum::extract::Path), rejection(ApiError))]
pub struct Path<T>(pub T);

/// `axum::extract::Query` with failures in our error envelope.
#[derive(FromRequestParts)]
#[from_request(via(axum::extract::Query), rejection(ApiError))]
pub struct Query<T>(pub T);

impl From<PathRejection> for ApiError {
    fn from(_: PathRejection) -> Self {
        Self::NotFound
    }
}

impl From<QueryRejection> for ApiError {
    fn from(rejection: QueryRejection) -> Self {
        Self::invalid("invalid_request", rejection.body_text())
    }
}
