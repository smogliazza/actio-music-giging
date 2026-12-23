// SPDX-License-Identifier: Apache-2.0
//! Private, named groups of diagrams. Being in a collection grants nothing: a
//! diagram that is no longer public simply disappears from other people's.

use axum::{Json, extract::State, http::StatusCode};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    auth::{handlers::clean_name, session::CurrentUser},
    diagrams::{CatalogQuery, DiagramPage, PageQuery, Scope, list},
    error::{ApiError, ApiResult, Body, ErrorBody, Path, Query},
    limits::Key,
    state::{AppState, Inner},
};

const MAX_COLLECTIONS: i64 = 100;
const MAX_ITEMS: i64 = 500;

#[derive(Serialize, ToSchema)]
pub struct Collection {
    pub id: Uuid,
    pub name: String,
    /// Diagrams in it that you can still open.
    pub count: i64,
    /// Whether it holds the diagram named in the request.
    pub contains: bool,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CollectionName {
    #[schema(min_length = 1, max_length = 80)]
    pub name: String,
}

#[derive(Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct CollectionQuery {
    /// Fills in `contains` for this diagram.
    pub diagram: Option<Uuid>,
}

/// My collections
#[utoipa::path(get, path = "/collections", tag = "collections", operation_id = "my_collections", params(CollectionQuery), responses((status = 200, body = [Collection]), (status = 401, body = ErrorBody)))]
pub async fn mine(
    State(state): State<AppState>,
    user: CurrentUser,
    Query(query): Query<CollectionQuery>,
) -> ApiResult<Json<Vec<Collection>>> {
    let collections = sqlx::query_as!(
        Collection,
        r#"SELECT c.id, c.name,
             (SELECT count(*) FROM collection_items i JOIN diagrams d ON d.id = i.diagram_id
              WHERE i.collection_id = c.id AND (d.owner_id = $1 OR d.visibility = 'public')) AS "count!",
             EXISTS (SELECT 1 FROM collection_items WHERE collection_id = c.id AND diagram_id = $2) AS "contains!"
           FROM collections c WHERE c.owner_id = $1 ORDER BY lower(c.name), c.id"#,
        user.id,
        query.diagram
    )
    .fetch_all(&state.db)
    .await?;
    Ok(Json(collections))
}

/// Create a collection
#[utoipa::path(post, path = "/collections", tag = "collections", operation_id = "create_collection", request_body = CollectionName, responses((status = 201, body = Collection), (status = 409, body = ErrorBody), (status = 422, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    user: CurrentUser,
    Body(input): Body<CollectionName>,
) -> ApiResult<(StatusCode, Json<Collection>)> {
    state.limits.write.check(Key::User(user.id))?;
    let name = clean_name(&input.name, 80)?;
    let mut tx = state.db.begin().await?;
    // The lock makes the count reliable when several arrive at once.
    sqlx::query!("SELECT id FROM users WHERE id = $1 FOR UPDATE", user.id).fetch_one(&mut *tx).await?;
    let owned = sqlx::query_scalar!("SELECT count(*) AS \"count!\" FROM collections WHERE owner_id = $1", user.id)
        .fetch_one(&mut *tx)
        .await?;
    if owned >= MAX_COLLECTIONS {
        return Err(ApiError::Conflict {
            code: "too_many_collections",
            message: "this account has reached its limit of collections",
        });
    }
    let id = Uuid::new_v4();
    sqlx::query!("INSERT INTO collections (id, owner_id, name) VALUES ($1, $2, $3)", id, user.id, name)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(Collection { id, name, count: 0, contains: false })))
}

/// Rename a collection
#[utoipa::path(patch, path = "/collections/{id}", tag = "collections", operation_id = "rename_collection", params(("id" = Uuid, Path)), request_body = CollectionName, responses((status = 204), (status = 404, body = ErrorBody)))]
pub async fn rename(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Body(input): Body<CollectionName>,
) -> ApiResult<StatusCode> {
    state.limits.write.check(Key::User(user.id))?;
    let name = clean_name(&input.name, 80)?;
    sqlx::query!("UPDATE collections SET name = $3 WHERE id = $1 AND owner_id = $2 RETURNING id", id, user.id, name)
        .fetch_one(&state.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Delete a collection
///
/// The diagrams in it are not affected.
#[utoipa::path(delete, path = "/collections/{id}", tag = "collections", operation_id = "delete_collection", params(("id" = Uuid, Path)), responses((status = 204), (status = 404, body = ErrorBody)))]
pub async fn delete(State(state): State<AppState>, user: CurrentUser, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    sqlx::query!("DELETE FROM collections WHERE id = $1 AND owner_id = $2 RETURNING id", id, user.id)
        .fetch_one(&state.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn require_owner(state: &Inner, id: Uuid, user: Uuid) -> ApiResult<()> {
    sqlx::query!("SELECT id FROM collections WHERE id = $1 AND owner_id = $2", id, user).fetch_one(&state.db).await?;
    Ok(())
}

/// Diagrams in a collection
#[utoipa::path(get, path = "/collections/{id}/diagrams", tag = "collections", operation_id = "collection_diagrams", params(("id" = Uuid, Path), PageQuery), responses((status = 200, body = DiagramPage), (status = 404, body = ErrorBody)))]
pub async fn diagrams(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Query(query): Query<PageQuery>,
) -> ApiResult<Json<DiagramPage>> {
    require_owner(&state, id, user.id).await?;
    let query = CatalogQuery { page: query.page, ..CatalogQuery::default() };
    Ok(Json(list(&state, Scope::Collection(id), Some(user.id), query).await?))
}

/// Add a diagram to a collection
///
/// It must be yours or public.
#[utoipa::path(put, path = "/collections/{id}/diagrams/{diagram_id}", tag = "collections", operation_id = "add_to_collection", params(("id" = Uuid, Path), ("diagram_id" = Uuid, Path)), responses((status = 204), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn add(
    State(state): State<AppState>,
    user: CurrentUser,
    Path((id, diagram_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    state.limits.write.check(Key::User(user.id))?;
    let mut tx = state.db.begin().await?;
    sqlx::query!("SELECT id FROM collections WHERE id = $1 AND owner_id = $2 FOR UPDATE", id, user.id)
        .fetch_one(&mut *tx)
        .await?;
    sqlx::query!(
        "SELECT id FROM diagrams WHERE id = $1 AND (owner_id = $2 OR visibility = 'public')",
        diagram_id,
        user.id
    )
    .fetch_one(&mut *tx)
    .await?;
    let held = sqlx::query_scalar!("SELECT count(*) AS \"count!\" FROM collection_items WHERE collection_id = $1", id)
        .fetch_one(&mut *tx)
        .await?;
    if held >= MAX_ITEMS {
        return Err(ApiError::Conflict { code: "collection_full", message: "this collection is full" });
    }
    sqlx::query!(
        "INSERT INTO collection_items (collection_id, diagram_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        id,
        diagram_id
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Take a diagram out of a collection
#[utoipa::path(delete, path = "/collections/{id}/diagrams/{diagram_id}", tag = "collections", operation_id = "remove_from_collection", params(("id" = Uuid, Path), ("diagram_id" = Uuid, Path)), responses((status = 204), (status = 404, body = ErrorBody)))]
pub async fn remove(
    State(state): State<AppState>,
    user: CurrentUser,
    Path((id, diagram_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    require_owner(&state, id, user.id).await?;
    sqlx::query!("DELETE FROM collection_items WHERE collection_id = $1 AND diagram_id = $2", id, diagram_id)
        .execute(&state.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
