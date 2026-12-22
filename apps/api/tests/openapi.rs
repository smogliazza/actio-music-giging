// SPDX-License-Identifier: Apache-2.0
#![allow(clippy::unwrap_used)]
/// The web client is typed from this file, so it must not drift.
#[test]
fn the_committed_api_description_is_current() {
    let current = musical_sketch_api::http::openapi().to_pretty_json().unwrap();
    let committed = std::fs::read_to_string("../../docs/api/openapi.json").unwrap();
    assert!(committed.trim() == current.trim(), "run: cargo run -- openapi > docs/api/openapi.json");
}
