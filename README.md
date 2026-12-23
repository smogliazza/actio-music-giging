# Musical Sketch

Sketch a song's arrangement, rehearse it with a metronome and pads, and let the whole band follow it
live on their own screens.

- **Compose.** Sections, repeats and alternative routes on a graph, with the same music on a
  timeline. Type chords such as `Am7` or `F/C` straight onto the beats.
- **Rehearse.** Metronome, chord pads, loops, count-in and tempo changes, all generated in the
  browser. Chords can be read as letters, Nashville numbers, Roman numerals or solfège.
- **Perform.** A large, dark, glanceable view of the current chord, the next one and the next cue.
- **Jam Mode.** One director leads and performers join with a six-character code, no account needed.
  Only positions and states are sent. **Audio never leaves the device it plays on.**
- **Works offline.** Everything except sharing works without an account or a connection. An account
  adds cloud copies, version history, sharing and a public catalog.

The interface is in English and Spanish.

## Run it on your computer

You need Node 22.12 or newer, Rust, and Docker for the database.

```bash
corepack enable && pnpm install
```

```bash
pnpm dev
```

The app is now at <http://localhost:5173>, and all local features work. For accounts, sharing and
Jam Mode, start the database and the API in a second terminal:

```bash
docker compose -f compose.dev.yaml up -d
```

```bash
export DATABASE_URL=postgres://sketch:sketch@127.0.0.1/sketch_dev PUBLIC_URL=http://localhost:5173 MAIL_DIRECTORY=.outbox
```

```bash
cargo run -- migrate && cargo run
```

Mail is written to `.outbox/` instead of being sent. Look there for the confirmation link.

To put it on a server, see [self-hosting](docs/self-hosting.md).

## Find your way around

| Where                   | What                                                                      |
| ----------------------- | ------------------------------------------------------------------------- |
| `packages/*-engine`     | Pure music, notation, timeline, arrangement and audio logic. No React.    |
| `packages/shared-types` | The document format, the Jam messages and the generated API types.        |
| `packages/ui`           | Accessible interface components.                                          |
| `apps/web`              | The web app (React, installable, offline-first).                          |
| `apps/api`              | The API and Jam server (Rust, Axum, PostgreSQL).                          |
| `fixtures`              | Documents that both the TypeScript and the Rust validators are tested on. |
| `infrastructure`        | Container files, proxy, monitoring, backup and restore.                   |

Read next: [product](docs/product/overview.md), [architecture](docs/architecture/overview.md), [decisions](docs/decisions/README.md),
[document format](docs/document-format.md), [API](docs/api/README.md),
[security](docs/security/overview.md), [contributing](CONTRIBUTING.md).

## Not there yet

Ratings and reviews, which wait for moderation and abuse reporting. See the
[product overview](docs/product/overview.md) for what is done and what is left out on purpose.

## License

[Apache-2.0](LICENSE). Notices for bundled software are listed in [NOTICE](NOTICE).
