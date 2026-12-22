# Document format

A `.sketch.json` file is UTF-8 JSON, at most 1 MB, with `"format": "musical-sketch"` and a
`schemaVersion`. The current version is **1**. [`fixtures/valid`](../fixtures/valid) has a complete
example. The authoritative definition is `packages/shared-types/src/diagram.ts`;
`apps/api/src/domain/document.rs` enforces the same rules on the server.

| Field                            | Meaning                                                            |
| -------------------------------- | ------------------------------------------------------------------ |
| `id`                             | UUID. Copies get a new one.                                        |
| `revision`                       | Assigned by the server. 0 for work that was never saved to one.    |
| `key`, `tempo`, `meter`, `swing` | Defaults. A section can override the first three.                  |
| `sections`                       | Length in bars, optional pickup, and events: chords, cues, meters. |
| `connections`                    | Allowed moves: `next`, `branch`, `repeat`, `return`.               |
| `paths`, `activePathId`          | The orders in which sections are actually played.                  |
| `provenance`                     | Source, revision, title and creator, for a copy.                   |

- **Positions** are a measure within the section, from 0, and a tick within that measure. There are
  960 ticks per quarter note. Measure -1 is the pickup.
- **Pitches** are a letter and an accidental, so F♯ and G♭ stay different. Chords are stored by
  structure, never as display text.
- **`next` and `branch` links never form a loop.** Going back takes a `repeat` or a `return`.
- Unknown fields are rejected, so that nothing is dropped without notice.

## Changing the format

Any change that an older reader would reject needs a new `schemaVersion`. Add a migration from the
previous version to `packages/arrangement-engine/src/portable.ts` and keep the old fixture as a test.
Files from a newer version are refused with an explanation and never partly read.
