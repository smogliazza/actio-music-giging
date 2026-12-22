# ADR-0005: Jam Mode synchronises state, never audio

Status: accepted. The audio boundary is non-negotiable per the specification.

- The WebSocket contract has no binary messages and no field that could carry audio. The server
  closes connections that send binary frames.
- A session is bound to one diagram revision. Later saves do not affect it. The director moves the
  session to a newer revision with an explicit `revision.activate` command.
- Every accepted command produces an event with a server-assigned sequence and timestamp, holding
  the complete transport state (about 300 bytes). Any single event therefore repairs a client that
  missed earlier ones.
- Clients extrapolate the playhead from the last anchor, using server time estimated from ping
  round trips. The director re-anchors every few seconds. This is best-effort visual guidance.
- Reconnecting or lagging clients receive a snapshot instead of a replay of missed events. Because
  every event holds the complete state, a replay could tell them nothing more.
- State is written to PostgreSQL before it is broadcast, so a server restart loses nothing accepted.
- **Joining (owner's decision, 2026-12-22):** the director needs an account; performers join as
  guests with a session code and a display name. They get an HttpOnly, session-scoped, read-only
  token that stops working when the session closes.
- One API process holds the live sessions. Running several would need shared pub/sub (Redis), which
  is deliberately not introduced yet.
