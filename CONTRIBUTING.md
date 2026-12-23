# Contributing

Set the project up as the [README](README.md) describes. Before opening a pull request, run what CI
runs:

```bash
pnpm format:check && pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

```bash
cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

```bash
pnpm e2e --trace off
```

The Rust tests and the end-to-end tests need `DATABASE_URL`. The Rust tests create and drop their
own databases. The end-to-end tests use the one it names and need `pnpm build` first.

## When you change…

- **An SQL query or a migration:** apply migrations, then run `cargo sqlx prepare -- --all-targets`
  in `apps/api` and commit `.sqlx`. Never edit a migration that has been released; add another.
- **An API route:** run `pnpm api:document && pnpm api:types` and commit both files. A test fails if
  they are out of date.
- **The document format:** change the Zod schema and the Rust types together, extend `fixtures`, and
  follow the versioning rules in [document format](docs/document-format.md).
- **Dependencies:** run `pnpm notices` and commit both files.
- **Interface text:** add the key to both `en.json` and `es.json`. Tests compare them.
- **Something structural:** record why in `docs/decisions`.

Keep music logic in the engines, free of React and the browser. Jam Mode must never carry audio.
Start each source file with an `SPDX-License-Identifier: Apache-2.0` comment.

Load checks for Jam Mode take about a minute:

```bash
cargo test --release --test load -- --ignored --nocapture --test-threads 1
```
