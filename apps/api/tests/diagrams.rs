// SPDX-License-Identifier: Apache-2.0
#![allow(clippy::unwrap_used)]
mod common;
use common::*;
use musical_sketch_api::MIGRATOR;
use serde_json::json;
use sqlx::PgPool;

#[sqlx::test(migrator = "MIGRATOR")]
async fn saving_adds_revisions_and_never_overwrites(db: PgPool) {
    let app = app(db);
    let mut ana = app.user("ana").await;
    let mut document = song("First");
    let id = document["id"].as_str().unwrap().to_owned();
    let created = ana.post("/diagrams", json!({ "document": document })).await.expect(201);
    assert_eq!((&created["revision"], &created["document"]["revision"]), (&json!(1), &json!(1)));
    ana.post("/diagrams", json!({ "document": document })).await.refused(409, "id_taken");

    let path = format!("/diagrams/{id}");
    document["title"] = json!("Second");
    ana.put(&path, json!({ "expected_revision": 1, "document": document })).await.expect(200);
    document["title"] = json!("Stale");
    let stale = ana.put(&path, json!({ "expected_revision": 1, "document": document })).await;
    assert_eq!(stale.body["error"]["current_revision"], 2);
    stale.refused(409, "revision_conflict");

    let versions = ana.get(&format!("{path}/versions")).await.expect(200);
    assert_eq!(versions.as_array().unwrap().len(), 2);
    let first = ana.get(&format!("{path}/versions/1")).await.expect(200);
    assert_eq!(first["document"]["title"], "First");
    assert_eq!(ana.get(&path).await.expect(200)["document"]["title"], "Second");
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn concurrent_saves_let_exactly_one_through(db: PgPool) {
    let app = app(db);
    let mut ana = app.user("ana").await;
    let document = song("Race");
    let path = format!("/diagrams/{}", document["id"].as_str().unwrap());
    ana.post("/diagrams", json!({ "document": document })).await.expect(201);
    let attempts = (0..8).map(|_| {
        let (mut client, path) = (ana.clone(), path.clone());
        let body = json!({ "expected_revision": 1, "document": document });
        async move { client.put(&path, body).await.status.as_u16() }
    });
    let mut statuses = futures_util::future::join_all(attempts).await;
    statuses.sort_unstable();
    assert_eq!(statuses, [200, 409, 409, 409, 409, 409, 409, 409]);
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn invalid_documents_are_refused(db: PgPool) {
    let app = app(db);
    let mut ana = app.user("ana").await;
    let mut document = song("Bad");
    document["sections"][0]["measures"] = json!(0);
    ana.post("/diagrams", json!({ "document": document })).await.refused(422, "invalid_document");
    let mut document = song("Extra");
    document["audio"] = json!("data");
    ana.post("/diagrams", json!({ "document": document })).await.refused(422, "invalid_document");
    let mut document = song("Huge");
    document["notes"] = json!("x".repeat(1_200_000));
    ana.post("/diagrams", json!({ "document": document })).await.refused(413, "too_large");
    ana.get("/diagrams/not-a-uuid").await.refused(404, "not_found");
}

/// Every route that names a private diagram, tried by someone else.
#[sqlx::test(migrator = "MIGRATOR")]
async fn private_work_looks_missing_to_everyone_else(db: PgPool) {
    let app = app(db);
    let mut ana = app.user("ana").await;
    let mut ben = app.user("ben").await;
    let document = song("Secret");
    let id = document["id"].as_str().unwrap().to_owned();
    ana.post("/diagrams", json!({ "document": document })).await.expect(201);
    let path = format!("/diagrams/{id}");
    app.client().get(&path).await.refused(404, "not_found");
    ben.get(&path).await.refused(404, "not_found");
    ben.put(&path, json!({ "expected_revision": 1, "document": document })).await.refused(404, "not_found");
    ben.delete(&path).await.refused(404, "not_found");
    ben.put(&format!("{path}/visibility"), json!({ "visibility": "public" })).await.refused(404, "not_found");
    ben.get(&format!("{path}/versions")).await.refused(404, "not_found");
    ben.get(&format!("{path}/versions/1")).await.refused(404, "not_found");
    ben.post(&format!("{path}/copy"), json!({ "title": "Mine" })).await.refused(404, "not_found");
    ben.put(&format!("{path}/bookmark"), json!({})).await.refused(404, "not_found");
    ben.post("/jams", json!({ "diagram_id": id })).await.refused(404, "not_found");
    assert_eq!(ben.get("/catalog").await.expect(200)["items"], json!([]));
    // Public work can be read by all, but history and changes stay with the owner.
    ana.put(&format!("{path}/visibility"), json!({ "visibility": "public" })).await.expect(200);
    ben.get(&path).await.expect(200);
    ben.get(&format!("{path}/versions")).await.refused(404, "not_found");
    ben.delete(&path).await.refused(404, "not_found");
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn unlisted_work_opens_only_through_its_current_link(db: PgPool) {
    let app = app(db);
    let mut ana = app.user("ana").await;
    let mut ben = app.user("ben").await;
    let id = ana.save_new("Linked").await;
    let visibility = format!("/diagrams/{id}/visibility");
    let shared = ana.put(&visibility, json!({ "visibility": "unlisted" })).await.expect(200);
    let link = format!("/shared/{}", shared["share_token"].as_str().unwrap());
    let seen = app.client().get(&link).await.expect(200);
    assert_eq!((&seen["is_owner"], &seen["share_token"]), (&json!(false), &json!(null)));
    ben.get(&format!("/diagrams/{id}")).await.refused(404, "not_found");
    assert_eq!(ben.get("/catalog").await.expect(200)["items"], json!([]));
    ben.post(&format!("{link}/copy"), json!({ "title": "Copy" })).await.expect(201);
    ana.put(&visibility, json!({ "visibility": "private" })).await.expect(200);
    ben.get(&link).await.refused(404, "not_found");
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn copies_keep_their_attribution(db: PgPool) {
    let app = app(db);
    let mut ana = app.user("ana").await;
    let mut ben = app.user("ben").await;
    let id = ana.save_new("Original").await;
    ana.put(&format!("/diagrams/{id}/visibility"), json!({ "visibility": "public" })).await.expect(200);
    ben.post(&format!("/diagrams/{id}/copy"), json!({ "title": "" })).await.refused(422, "invalid_document");
    let copy = ben.post(&format!("/diagrams/{id}/copy"), json!({ "title": "Reharmonised" })).await.expect(201);
    let expected =
        json!({ "sourceDiagramId": id, "sourceRevision": 1, "sourceTitle": "Original", "sourceCreator": "ana" });
    assert_eq!(copy["document"]["provenance"], expected);
    assert_eq!((&copy["visibility"], &copy["is_owner"]), (&json!("private"), &json!(true)));
    // Saving without it does not remove it, not even once the source is gone.
    ana.delete(&format!("/diagrams/{id}")).await.expect(204);
    let mut document = copy["document"].clone();
    document["provenance"] = json!(null);
    let path = format!("/diagrams/{}", copy["id"].as_str().unwrap());
    let saved = ben.put(&path, json!({ "expected_revision": 1, "document": document })).await.expect(200);
    assert_eq!(saved["document"]["provenance"], expected);
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn the_catalog_searches_filters_sorts_and_pages(db: PgPool) {
    let app = app(db);
    let mut ana = app.user("ana").await;
    let mut ids = Vec::new();
    for (index, title) in ["100% Blue", "Quiet Road", "Blue Hour"].iter().enumerate() {
        let mut document = song(title);
        document["tempo"]["bpm"] = json!(80 + 40 * index);
        ana.post("/diagrams", json!({ "document": document })).await.expect(201);
        let id = document["id"].as_str().unwrap().to_owned();
        ana.put(&format!("/diagrams/{id}/visibility"), json!({ "visibility": "public" })).await.expect(200);
        ids.push(id);
    }
    let mut client = app.client();
    for (query, expected) in [
        ("", vec!["Blue Hour", "Quiet Road", "100% Blue"]),
        ("?q=blue", vec!["Blue Hour", "100% Blue"]),
        ("?q=%25", vec!["100% Blue"]),
        ("?q=_", vec![]),
        ("?q=ANA&bpm_min=100&bpm_max=130", vec!["Quiet Road"]),
        ("?key=F%23&mode=lydian", vec![]),
        ("?page=1", vec![]),
    ] {
        let found = client.get(&format!("/catalog{query}")).await.expect(200);
        let titles: Vec<_> = found["items"].as_array().unwrap().iter().map(|d| d["title"].as_str().unwrap()).collect();
        assert_eq!(titles, expected, "{query}");
    }
    let bookmark = format!("/diagrams/{}/bookmark", ids[0]);
    ana.put(&bookmark, json!({})).await.expect(204);
    ana.put(&bookmark, json!({})).await.expect(204);
    let popular = client.get("/catalog?sort=popular").await.expect(200);
    assert_eq!(
        (&popular["items"][0]["title"], &popular["items"][0]["bookmark_count"]),
        (&json!("100% Blue"), &json!(1))
    );
    assert_eq!(ana.get("/bookmarks").await.expect(200)["items"].as_array().unwrap().len(), 1);
    ana.put(&format!("/diagrams/{}/visibility", ids[0]), json!({ "visibility": "private" })).await.expect(200);
    assert_eq!(ana.get("/bookmarks").await.expect(200)["items"], json!([]));
}
