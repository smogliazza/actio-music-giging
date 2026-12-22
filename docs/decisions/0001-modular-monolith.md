# ADR-0001: Modular monolith with pure domain engines

Status: accepted (foundation plan approved by the project owner, 2026-12-22)

## Context

The specification asks for well-separated, independently testable domain modules without deploying
each one as a service, and for domain logic that does not depend on React, Axum, SQLx or Web Audio.

## Decision

- One pnpm workspace (`apps/web`, `packages/*`) and one Cargo workspace (`apps/api`).
- `music`, `notation`, `timeline` and `arrangement` engines are pure TypeScript: values in, values
  out. ESLint blocks React, storage, DOM and network access in them.
- Dependencies point one way: `shared-types` ← `music` ← `notation`; `shared-types` ← `timeline` ←
  `arrangement`. Only `apps/web` composes everything.
- Packages export TypeScript source. There is no per-package build step.
- The API repeats document validation in Rust, because the server must not trust the client. Both
  implementations run against the same files in `fixtures/`, which stops them drifting apart.

## Alternatives

- Rust engines compiled to WASM would avoid the duplicate validator, but WASM is excluded from the
  initial architecture.
- JSON Schema shared by both sides cannot express graph, path or bar-length rules.

## Consequences

A rule change to the document needs an edit in `packages/arrangement-engine/src/validate.ts`, in
`apps/api/src/domain/document.rs`, and a new entry in `fixtures/invalid-mutations.json`.
