// SPDX-License-Identifier: Apache-2.0
//! Cloud diagrams. Every save adds an immutable revision. A diagram that the
//! caller may not see answers exactly like one that does not exist.

use axum::{Json, extract::State, http::StatusCode};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    auth::{
        ClientIp, Token,
        session::{CurrentUser, MaybeUser},
    },
    domain::document::{Document, Provenance},
    error::{ApiError, ApiResult, Body, ErrorBody, Path, Query},
    limits::Key,
    state::{AppState, Inner},
};

/// Keeps one account from filling the disk.
const MAX_DIAGRAMS: i64 = 500;
const KEPT_REVISIONS: i32 = 200;
const PAGE_SIZE: i64 = 24;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum Visibility {
    Private,
    /// Anyone with the link can read it. Not listed.
    Unlisted,
    /// Listed in the catalog.
    Public,
}

impl Visibility {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Private => "private",
            Self::Unlisted => "unlisted",
            Self::Public => "public",
        }
    }
}

impl From<String> for Visibility {
    fn from(text: String) -> Self {
        match text.as_str() {
            "public" => Self::Public,
            "unlisted" => Self::Unlisted,
            _ => Self::Private,
        }
    }
}

#[derive(Serialize, ToSchema)]
pub struct DiagramDetail {
    pub id: Uuid,
    pub revision: i32,
    pub creator: String,
    pub creator_id: Uuid,
    pub is_owner: bool,
    pub visibility: Visibility,
    /// Only shown to the owner.
    pub share_token: Option<String>,
    pub bookmarked: bool,
    pub updated_at: DateTime<Utc>,
    /// The arrangement in the Musical Sketch document format.
    #[schema(value_type = HashMap<String, Value>)]
    pub document: Value,
}

#[derive(Serialize, ToSchema)]
pub struct DiagramSummary {
    pub id: Uuid,
    pub title: String,
    pub creator: String,
    pub creator_id: Uuid,
    pub key_tonic: String,
    pub key_mode: String,
    pub bpm: f64,
    pub meter: String,
    pub genre: String,
    pub style: String,
    pub difficulty: Option<String>,
    pub tags: Vec<String>,
    pub instruments: Vec<String>,
    pub visibility: Visibility,
    pub revision: i32,
    pub updated_at: DateTime<Utc>,
    pub bookmark_count: i64,
    pub bookmarked: bool,
}

#[derive(Serialize, ToSchema)]
pub struct DiagramPage {
    pub items: Vec<DiagramSummary>,
    pub has_more: bool,
}

#[derive(Serialize, ToSchema)]
pub struct VersionSummary {
    pub revision: i32,
    pub created_at: DateTime<Utc>,
}

#[derive(Serialize, ToSchema)]
pub struct VersionPage {
    pub items: Vec<VersionSummary>,
    pub has_more: bool,
}

#[derive(Serialize, ToSchema)]
pub struct Version {
    pub revision: i32,
    #[schema(value_type = HashMap<String, Value>)]
    pub document: Value,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateDiagram {
    #[schema(value_type = HashMap<String, Value>)]
    pub document: Value,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SaveDiagram {
    /// The revision these changes are based on.
    pub expected_revision: i32,
    #[schema(value_type = HashMap<String, Value>)]
    pub document: Value,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SetVisibility {
    pub visibility: Visibility,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CopyDiagram {
    /// Title of the copy.
    pub title: String,
}

#[derive(Clone, Copy, Default, PartialEq, Eq, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum Sort {
    #[default]
    Recent,
    /// By number of bookmarks.
    Popular,
}

#[derive(Default, Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct CatalogQuery {
    /// Matches title, creator, genre, style and tags.
    pub q: Option<String>,
    /// Tonic as the document writes it, e.g. `Bb`.
    pub key: Option<String>,
    pub mode: Option<String>,
    pub meter: Option<String>,
    pub difficulty: Option<String>,
    pub genre: Option<String>,
    pub instrument: Option<String>,
    /// `creator_id` of one creator.
    pub creator: Option<Uuid>,
    pub bpm_min: Option<f64>,
    pub bpm_max: Option<f64>,
    #[serde(default)]
    pub sort: Sort,
    #[serde(default)]
    pub page: i64,
}

#[derive(Default, Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct PageQuery {
    #[serde(default)]
    pub page: i64,
}

pub enum Scope {
    Catalog,
    Mine,
    Bookmarks,
    /// The caller must have checked who owns it.
    Collection(Uuid),
}

fn contains(text: Option<String>) -> Option<String> {
    let text = text.map(|t| t.trim().chars().take(100).collect::<String>()).filter(|t| !t.is_empty())?;
    let escaped = text.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
    Some(format!("%{escaped}%"))
}

pub async fn list(state: &Inner, scope: Scope, user: Option<Uuid>, query: CatalogQuery) -> ApiResult<DiagramPage> {
    let (scope, collection) = match scope {
        Scope::Catalog => ("catalog", None),
        Scope::Mine => ("mine", None),
        Scope::Bookmarks => ("bookmarks", None),
        Scope::Collection(id) => ("collection", Some(id)),
    };
    let offset = query.page.clamp(0, 1000) * PAGE_SIZE;
    let mut items = sqlx::query_as!(
        DiagramSummary,
        r#"SELECT d.id, d.title, u.display_name AS creator, d.owner_id AS creator_id, d.key_tonic, d.key_mode, d.bpm, d.meter, d.genre, d.style,
             d.difficulty, d.tags, d.instruments, d.visibility, d.current_revision AS revision, d.updated_at,
             b.count AS "bookmark_count!",
             EXISTS (SELECT 1 FROM bookmarks WHERE diagram_id = d.id AND user_id = $2) AS "bookmarked!"
           FROM diagrams d
           JOIN users u ON u.id = d.owner_id
           CROSS JOIN LATERAL (SELECT count(*) FROM bookmarks WHERE diagram_id = d.id) b
           WHERE CASE $1::text
               WHEN 'mine' THEN d.owner_id = $2
               WHEN 'bookmarks' THEN d.visibility = 'public' AND EXISTS (SELECT 1 FROM bookmarks WHERE diagram_id = d.id AND user_id = $2)
               WHEN 'collection' THEN (d.owner_id = $2 OR d.visibility = 'public')
                 AND EXISTS (SELECT 1 FROM collection_items WHERE collection_id = $15 AND diagram_id = d.id)
               ELSE d.visibility = 'public' END
             AND ($3::text IS NULL OR d.title ILIKE $3 OR u.display_name ILIKE $3 OR d.genre ILIKE $3 OR d.style ILIKE $3
                  OR EXISTS (SELECT 1 FROM unnest(d.tags) t WHERE t ILIKE $3))
             AND ($4::text IS NULL OR d.key_tonic = $4)
             AND ($5::text IS NULL OR d.key_mode = $5)
             AND ($6::text IS NULL OR d.meter = $6)
             AND ($7::text IS NULL OR d.difficulty = $7)
             AND ($8::text IS NULL OR d.genre ILIKE $8 OR d.style ILIKE $8)
             AND ($9::text IS NULL OR EXISTS (SELECT 1 FROM unnest(d.instruments) i WHERE i ILIKE $9))
             AND ($10::float8 IS NULL OR d.bpm >= $10)
             AND ($11::float8 IS NULL OR d.bpm <= $11)
             AND ($16::uuid IS NULL OR d.owner_id = $16)
           ORDER BY CASE WHEN $12 THEN b.count END DESC NULLS LAST,
             CASE WHEN $1 = 'catalog' THEN d.published_at ELSE d.updated_at END DESC, d.id
           LIMIT $13 OFFSET $14"#,
        scope,
        user,
        contains(query.q),
        query.key,
        query.mode,
        query.meter,
        query.difficulty,
        contains(query.genre),
        contains(query.instrument),
        query.bpm_min,
        query.bpm_max,
        query.sort == Sort::Popular,
        PAGE_SIZE + 1,
        offset,
        collection,
        query.creator
    )
    .fetch_all(&state.db)
    .await?;
    let has_more = items.len() as i64 > PAGE_SIZE;
    items.truncate(PAGE_SIZE as usize);
    Ok(DiagramPage { items, has_more })
}

/// Who may read a diagram, and through what.
enum Access<'a> {
    Id(Uuid),
    ShareToken(&'a str),
}

async fn read(state: &Inner, access: Access<'_>, user: Option<Uuid>) -> ApiResult<DiagramDetail> {
    let (id, token) = match access {
        Access::Id(id) => (Some(id), None),
        Access::ShareToken(token) => (None, Some(token)),
    };
    let row = sqlx::query!(
        r#"SELECT d.id, d.current_revision, d.visibility, d.share_token, d.updated_at, d.owner_id, u.display_name, v.document,
             coalesce(d.owner_id = $3, false) AS "is_owner!",
             EXISTS (SELECT 1 FROM bookmarks WHERE diagram_id = d.id AND user_id = $3) AS "bookmarked!"
           FROM diagrams d
           JOIN users u ON u.id = d.owner_id
           JOIN diagram_versions v ON v.diagram_id = d.id AND v.revision = d.current_revision
           WHERE (d.id = $1 AND (d.owner_id = $3 OR d.visibility = 'public')) OR d.share_token = $2"#,
        id,
        token,
        user
    )
    .fetch_one(&state.db)
    .await?;
    Ok(DiagramDetail {
        id: row.id,
        revision: row.current_revision,
        creator: row.display_name,
        creator_id: row.owner_id,
        is_owner: row.is_owner,
        visibility: row.visibility.into(),
        share_token: row.share_token.filter(|_| row.is_owner),
        bookmarked: row.bookmarked,
        updated_at: row.updated_at,
        document: row.document,
    })
}

fn encode(document: &Document) -> ApiResult<Value> {
    serde_json::to_value(document).map_err(|e| ApiError::Internal(e.into()))
}

/// Inserts a new diagram at revision 1. `document` must already be validated.
async fn insert(state: &Inner, owner: Uuid, mut document: Document) -> ApiResult<DiagramDetail> {
    document.revision = 1;
    let mut tx = state.db.begin().await?;
    // The lock makes the count reliable when one account sends several at once.
    sqlx::query!("SELECT id FROM users WHERE id = $1 FOR UPDATE", owner).fetch_one(&mut *tx).await?;
    let owned = sqlx::query_scalar!("SELECT count(*) AS \"count!\" FROM diagrams WHERE owner_id = $1", owner)
        .fetch_one(&mut *tx)
        .await?;
    if owned >= MAX_DIAGRAMS {
        return Err(ApiError::Conflict {
            code: "too_many_diagrams",
            message: "this account has reached its limit of saved arrangements",
        });
    }
    let created = sqlx::query!(
        "INSERT INTO diagrams (id, owner_id, current_revision, source_diagram_id, source_revision, title, key_tonic, key_mode, bpm, meter, genre, style, difficulty, tags, instruments)
         VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) ON CONFLICT (id) DO NOTHING",
        document.id,
        owner,
        document.provenance.as_ref().map(|p| p.source_diagram_id),
        document.provenance.as_ref().map(|p| p.source_revision),
        document.title,
        document.key.tonic.to_string(),
        document.key.mode.as_str(),
        document.tempo.bpm,
        document.meter.to_string(),
        document.metadata.genre,
        document.metadata.style,
        document.metadata.difficulty.map(|d| d.as_str()),
        &document.metadata.tags,
        &document.metadata.instruments
    )
    .execute(&mut *tx)
    .await?;
    if created.rows_affected() == 0 {
        return Err(ApiError::Conflict { code: "id_taken", message: "an arrangement with this id is already saved" });
    }
    insert_version(&mut tx, &document).await?;
    tx.commit().await?;
    read(state, Access::Id(document.id), Some(owner)).await
}

async fn insert_version(tx: &mut sqlx::PgConnection, document: &Document) -> ApiResult<()> {
    sqlx::query!(
        "INSERT INTO diagram_versions (diagram_id, revision, schema_version, document) VALUES ($1, $2, $3, $4)",
        document.id,
        document.revision,
        document.schema_version as i32,
        encode(document)?
    )
    .execute(tx)
    .await?;
    Ok(())
}

/// My arrangements
#[utoipa::path(get, path = "/diagrams", tag = "diagrams", params(PageQuery), responses((status = 200, body = DiagramPage), (status = 401, body = ErrorBody)))]
pub async fn mine(
    State(state): State<AppState>,
    user: CurrentUser,
    Query(query): Query<PageQuery>,
) -> ApiResult<Json<DiagramPage>> {
    let query = CatalogQuery { page: query.page, ..CatalogQuery::default() };
    Ok(Json(list(&state, Scope::Mine, Some(user.id), query).await?))
}

/// Save a new arrangement
#[utoipa::path(post, path = "/diagrams", tag = "diagrams", request_body = CreateDiagram, responses((status = 201, body = DiagramDetail), (status = 409, body = ErrorBody), (status = 422, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    user: CurrentUser,
    Body(input): Body<CreateDiagram>,
) -> ApiResult<(StatusCode, Json<DiagramDetail>)> {
    state.limits.write.check(Key::User(user.id))?;
    let document = Document::from_value(input.document)?;
    Ok((StatusCode::CREATED, Json(insert(&state, user.id, document).await?)))
}

/// Read an arrangement
#[utoipa::path(get, path = "/diagrams/{id}", tag = "diagrams", params(("id" = Uuid, Path)), responses((status = 200, body = DiagramDetail), (status = 404, body = ErrorBody)))]
pub async fn get(
    State(state): State<AppState>,
    user: MaybeUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<DiagramDetail>> {
    Ok(Json(read(&state, Access::Id(id), user.id()).await?))
}

/// Save a new revision
///
/// Fails with `revision_conflict` when the arrangement has moved on since
/// `expected_revision`. Nothing is overwritten.
#[utoipa::path(put, path = "/diagrams/{id}", tag = "diagrams", params(("id" = Uuid, Path)), request_body = SaveDiagram, responses((status = 200, body = DiagramDetail), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody), (status = 422, body = ErrorBody)))]
pub async fn save(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Body(input): Body<SaveDiagram>,
) -> ApiResult<Json<DiagramDetail>> {
    state.limits.write.check(Key::User(user.id))?;
    let mut document = Document::from_value(input.document)?;
    if document.id != id {
        return Err(ApiError::invalid("invalid_document", "the document belongs to another arrangement"));
    }
    let mut tx = state.db.begin().await?;
    let current = sqlx::query_scalar!(
        "SELECT current_revision FROM diagrams WHERE id = $1 AND owner_id = $2 FOR UPDATE",
        id,
        user.id
    )
    .fetch_one(&mut *tx)
    .await?;
    if current != input.expected_revision {
        return Err(ApiError::RevisionConflict { current });
    }
    document.revision = current + 1;
    // Attribution cannot be edited away.
    let provenance = sqlx::query_scalar!(
        "SELECT document -> 'provenance' FROM diagram_versions WHERE diagram_id = $1 AND revision = $2",
        id,
        current
    )
    .fetch_one(&mut *tx)
    .await?;
    document.provenance =
        serde_json::from_value(provenance.unwrap_or_default()).map_err(|e| ApiError::Internal(e.into()))?;
    insert_version(&mut tx, &document).await?;
    sqlx::query!(
        "UPDATE diagrams SET current_revision = $2, updated_at = now(), title = $3, key_tonic = $4, key_mode = $5, bpm = $6,
           meter = $7, genre = $8, style = $9, difficulty = $10, tags = $11, instruments = $12 WHERE id = $1",
        id,
        document.revision,
        document.title,
        document.key.tonic.to_string(),
        document.key.mode.as_str(),
        document.tempo.bpm,
        document.meter.to_string(),
        document.metadata.genre,
        document.metadata.style,
        document.metadata.difficulty.map(|d| d.as_str()),
        &document.metadata.tags,
        &document.metadata.instruments
    )
    .execute(&mut *tx)
    .await?;
    sqlx::query!(
        "DELETE FROM diagram_versions v WHERE diagram_id = $1 AND revision <= $2
         AND NOT EXISTS (SELECT 1 FROM jam_sessions j WHERE j.diagram_id = v.diagram_id AND j.diagram_revision = v.revision AND j.status = 'active')",
        id,
        document.revision - KEPT_REVISIONS
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(read(&state, Access::Id(id), Some(user.id)).await?))
}

/// Delete an arrangement with its history
#[utoipa::path(delete, path = "/diagrams/{id}", tag = "diagrams", params(("id" = Uuid, Path)), responses((status = 204), (status = 404, body = ErrorBody)))]
pub async fn delete(State(state): State<AppState>, user: CurrentUser, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let mut tx = state.db.begin().await?;
    sqlx::query!("SELECT id FROM diagrams WHERE id = $1 AND owner_id = $2 FOR UPDATE", id, user.id)
        .fetch_one(&mut *tx)
        .await?;
    let sessions = sqlx::query_scalar!("SELECT id FROM jam_sessions WHERE diagram_id = $1 AND status = 'active'", id)
        .fetch_all(&mut *tx)
        .await?;
    sqlx::query!("DELETE FROM diagrams WHERE id = $1", id).execute(&mut *tx).await?;
    tx.commit().await?;
    for session in sessions {
        state.hub.disconnect(session).await;
    }
    state.audit("diagram.delete", Some(user.id), Some(&id.to_string())).await;
    Ok(StatusCode::NO_CONTENT)
}

/// Change who can read an arrangement
///
/// Each switch to `unlisted` makes a new link; old links stop working.
#[utoipa::path(put, path = "/diagrams/{id}/visibility", tag = "diagrams", params(("id" = Uuid, Path)), request_body = SetVisibility, responses((status = 200, body = DiagramDetail), (status = 404, body = ErrorBody)))]
pub async fn set_visibility(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Body(input): Body<SetVisibility>,
) -> ApiResult<Json<DiagramDetail>> {
    state.limits.write.check(Key::User(user.id))?;
    // The link must be readable by its owner later, so this token is stored as it is.
    let token = if input.visibility == Visibility::Unlisted { Some(Token::generate()?.secret) } else { None };
    sqlx::query_scalar!(
        "UPDATE diagrams SET visibility = $3, share_token = $4,
           published_at = CASE WHEN $3 = 'public' THEN coalesce(published_at, now()) ELSE published_at END
         WHERE id = $1 AND owner_id = $2 RETURNING id",
        id,
        user.id,
        input.visibility.as_str(),
        token
    )
    .fetch_one(&state.db)
    .await?;
    state.audit("diagram.visibility", Some(user.id), Some(&format!("{id} {}", input.visibility.as_str()))).await;
    Ok(Json(read(&state, Access::Id(id), Some(user.id)).await?))
}

/// Revision history, newest first
#[utoipa::path(get, path = "/diagrams/{id}/versions", tag = "diagrams", params(("id" = Uuid, Path), PageQuery), responses((status = 200, body = VersionPage), (status = 404, body = ErrorBody)))]
pub async fn versions(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Query(query): Query<PageQuery>,
) -> ApiResult<Json<VersionPage>> {
    sqlx::query!("SELECT id FROM diagrams WHERE id = $1 AND owner_id = $2", id, user.id).fetch_one(&state.db).await?;
    let mut items = sqlx::query_as!(
        VersionSummary,
        "SELECT revision, created_at FROM diagram_versions WHERE diagram_id = $1
         ORDER BY revision DESC LIMIT $2 OFFSET $3",
        id,
        PAGE_SIZE + 1,
        query.page.clamp(0, 1000) * PAGE_SIZE
    )
    .fetch_all(&state.db)
    .await?;
    let has_more = items.len() as i64 > PAGE_SIZE;
    items.truncate(PAGE_SIZE as usize);
    Ok(Json(VersionPage { items, has_more }))
}

/// Read one revision
#[utoipa::path(get, path = "/diagrams/{id}/versions/{revision}", tag = "diagrams", params(("id" = Uuid, Path), ("revision" = i32, Path)), responses((status = 200, body = Version), (status = 404, body = ErrorBody)))]
pub async fn version(
    State(state): State<AppState>,
    user: CurrentUser,
    Path((id, revision)): Path<(Uuid, i32)>,
) -> ApiResult<Json<Version>> {
    let version = sqlx::query_as!(
        Version,
        "SELECT v.revision, v.document FROM diagram_versions v JOIN diagrams d ON d.id = v.diagram_id
         WHERE d.id = $1 AND d.owner_id = $2 AND v.revision = $3",
        id,
        user.id,
        revision
    )
    .fetch_one(&state.db)
    .await?;
    Ok(Json(version))
}

async fn copy_from(
    state: &Inner,
    access: Access<'_>,
    user: &CurrentUser,
    title: String,
) -> ApiResult<(StatusCode, Json<DiagramDetail>)> {
    state.limits.write.check(Key::User(user.id))?;
    let source = read(state, access, Some(user.id)).await?;
    let mut document = Document::from_value(source.document)?;
    document.provenance = Some(Provenance {
        source_diagram_id: source.id,
        source_revision: source.revision,
        source_title: std::mem::replace(&mut document.title, title),
        source_creator: source.creator,
    });
    document.id = Uuid::new_v4();
    document.created_at = Utc::now();
    document.updated_at = document.created_at;
    // The new title came from the request, so the result is checked again.
    let document = Document::from_value(encode(&document)?)?;
    Ok((StatusCode::CREATED, Json(insert(state, user.id, document).await?)))
}

/// Copy an arrangement into my account
///
/// The copy records the revision, title and creator it came from.
#[utoipa::path(post, path = "/diagrams/{id}/copy", tag = "diagrams", params(("id" = Uuid, Path)), request_body = CopyDiagram, responses((status = 201, body = DiagramDetail), (status = 404, body = ErrorBody)))]
pub async fn copy(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Body(input): Body<CopyDiagram>,
) -> ApiResult<(StatusCode, Json<DiagramDetail>)> {
    copy_from(&state, Access::Id(id), &user, input.title).await
}

/// Read an arrangement through its share link
#[utoipa::path(get, path = "/shared/{token}", tag = "diagrams", params(("token" = String, Path)), responses((status = 200, body = DiagramDetail), (status = 404, body = ErrorBody)))]
pub async fn shared(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    user: MaybeUser,
    Path(token): Path<String>,
) -> ApiResult<Json<DiagramDetail>> {
    state.limits.search.check(Key::Ip(ip))?;
    Ok(Json(read(&state, Access::ShareToken(&token), user.id()).await?))
}

/// Copy an arrangement through its share link
#[utoipa::path(post, path = "/shared/{token}/copy", tag = "diagrams", params(("token" = String, Path)), request_body = CopyDiagram, responses((status = 201, body = DiagramDetail), (status = 404, body = ErrorBody)))]
pub async fn copy_shared(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(token): Path<String>,
    Body(input): Body<CopyDiagram>,
) -> ApiResult<(StatusCode, Json<DiagramDetail>)> {
    copy_from(&state, Access::ShareToken(&token), &user, input.title).await
}

/// Search public arrangements
#[utoipa::path(get, path = "/catalog", tag = "catalog", params(CatalogQuery), responses((status = 200, body = DiagramPage)))]
pub async fn catalog(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    user: MaybeUser,
    Query(query): Query<CatalogQuery>,
) -> ApiResult<Json<DiagramPage>> {
    state.limits.search.check(Key::Ip(ip))?;
    Ok(Json(list(&state, Scope::Catalog, user.id(), query).await?))
}

/// My bookmarks
#[utoipa::path(get, path = "/bookmarks", tag = "catalog", params(PageQuery), responses((status = 200, body = DiagramPage)))]
pub async fn bookmarks(
    State(state): State<AppState>,
    user: CurrentUser,
    Query(query): Query<PageQuery>,
) -> ApiResult<Json<DiagramPage>> {
    let query = CatalogQuery { page: query.page, ..CatalogQuery::default() };
    Ok(Json(list(&state, Scope::Bookmarks, Some(user.id), query).await?))
}

/// Bookmark a public arrangement
#[utoipa::path(put, path = "/diagrams/{id}/bookmark", tag = "catalog", params(("id" = Uuid, Path)), responses((status = 204), (status = 404, body = ErrorBody)))]
pub async fn add_bookmark(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    state.limits.write.check(Key::User(user.id))?;
    sqlx::query!("SELECT id FROM diagrams WHERE id = $1 AND visibility = 'public'", id).fetch_one(&state.db).await?;
    sqlx::query!("INSERT INTO bookmarks (user_id, diagram_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", user.id, id)
        .execute(&state.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Remove a bookmark
#[utoipa::path(delete, path = "/diagrams/{id}/bookmark", tag = "catalog", params(("id" = Uuid, Path)), responses((status = 204)))]
pub async fn remove_bookmark(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    sqlx::query!("DELETE FROM bookmarks WHERE user_id = $1 AND diagram_id = $2", user.id, id)
        .execute(&state.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
