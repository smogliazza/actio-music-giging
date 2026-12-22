# Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React app] --> Engines[Domain engines]
    UI --> Local[(IndexedDB)]
    Engines --> Audio[Web Audio]
  end
  UI -- HTTPS --> Caddy
  UI -- WebSocket: positions only --> Caddy
  Caddy --> Files[Static files]
  Caddy --> API[Rust API]
  API --> DB[(PostgreSQL)]
  API --> Mail[SMTP]
  API --> Google[Google sign-in]
```

## The rules that shape it

1. **One document, many views.** The graph, timeline, chord grid and perform view all render the same
   [document](../document-format.md). Views never keep musical state of their own.
2. **Time is integer ticks**, 960 per quarter note. Seconds appear only when sound is scheduled.
3. **The device comes first.** Edits go to IndexedDB. An account is a synchronised copy.
4. **The server decides revisions and Jam order.** Clients never number their own changes.
5. **Sound stays local.** No message or endpoint can carry it.

## Saving

An edit updates the editor, and 400 ms later IndexedDB. A counter detects a second tab. When signed
in, the change is sent two seconds after the last edit with the revision it is based on:

- The revision is current: the server stores a new, immutable revision.
- It is not: the server answers `revision_conflict` and changes nothing. The person then keeps their
  version, takes the other, or keeps both.

The server keeps the latest 200 revisions of each diagram.

## Playing

`timeline-engine` turns a path through the arrangement into bars, events and a tempo map.
`playback/score.ts` turns that into timed clicks and pads. `audio-engine` queues them on the audio
clock, a little ahead of time. The playhead is read back from the audio clock, never from a timer.

## Jam Mode

The director's own player leads. `features/jam/director.ts` compares it with what the server was last
told and sends the difference as commands. For each command the server:

1. checks the sender's role and validates the position against the active revision,
2. stores the new state,
3. broadcasts it with a sequence number and its own timestamp.

Every event holds the complete state, so a missed one does no harm. Performers estimate the server's
clock from ping round trips and work out the current position between messages. When contact is lost
the display dims and says that the position is not confirmed.

One API process holds the running sessions. After a restart they reload from the database. Running
several processes would need shared publish/subscribe, which is
[deliberately left out](../decisions/0005-jam-mode.md).

## Watching it run

Logs are JSON with a request ID, and never contain bodies, tokens or real paths of shared links.
Prometheus metrics are on a separate port. Setting `OTEL_EXPORTER_OTLP_ENDPOINT` also sends traces to
an OpenTelemetry collector.
