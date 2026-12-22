# API

[`openapi.json`](openapi.json) describes every route. It is generated from the server's code, and the
web app's types are generated from it. A running server also serves it at `/api/v1/openapi.json`.

- Sign-in uses an HttpOnly cookie. There are no API keys.
- Requests that change something need the header `X-Requested-With: sketch`. Browsers must also send
  them from the app's own address.
- Failures look like `{"error": {"code": "not_found", "message": "…"}}`. Rely on `code`; the message
  may change.
- Something you may not see answers 404, exactly like something that does not exist.
- To save a diagram, send the `expected_revision` your changes are based on. Error 409 with
  `revision_conflict` means someone saved in between, and `current_revision` says which is newest.

## Jam sessions

`GET /api/v1/jams/{id}/socket` opens a WebSocket for the director or a joined performer. Messages are
JSON text of at most 8 KB, defined in `packages/shared-types/src/jam.ts`.

| From   | `kind`                       | Meaning                                                             |
| ------ | ---------------------------- | ------------------------------------------------------------------- |
| Server | `snapshot`                   | Complete state. First message, and again after falling behind.      |
| Server | `event`                      | One change, with its `sequence` and the complete resulting state.   |
| Server | `participants`               | Who is connected.                                                   |
| Client | `command`                    | Director only. Repeating a `command_id` does not repeat the action. |
| Server | `ack`, `rejected`            | Answer to a command.                                                |
| Client | `ping`, answered with `pong` | Carries both clocks, for estimating the difference.                 |
| Server | `closed`                     | The session is over. Do not reconnect.                              |

Ignore an event whose `sequence` is not higher than the last one. If `diagram_revision` changes, fetch
`GET /api/v1/jams/{id}/document` again. A binary message, or more than 20 messages a second, ends the
connection.
