# ADR-0002: One semantic document, explicit paths, server-owned revisions

Status: accepted

## Decisions

**Chords are semantic.** A chord stores spelled root and bass, quality, seventh, extension,
alterations, additions and omissions. The interval set is derived, so it can never contradict the
label. Text such as `C#m7` is only ever produced by the notation engine. Equivalent spellings the
user can choose between (`Bm7♭5` and `Bø`) remain different values.

**The graph is a DAG plus explicit back edges.** `next` and `branch` connections must be acyclic.
Only `repeat` and `return` may go back, and each carries a maximum number of times it can be taken.

**A performance path is a list of steps, each naming the connection it took.** This records branch
choices and repeat counts directly, validates in one pass, and leaves the graph untouched. Storing
only "decisions" was considered; it needs replaying to know where a path goes and breaks silently
when the graph changes. After a structural edit, paths are re-fitted and stop at the first real gap.

**Schema version and revision are separate.** `schemaVersion` governs parsing. `revision` is
assigned only by the server when it accepts a save; 0 means the diagram has never been saved to an
account. Local edits are tracked outside the document.

**Naming.** Document fields use camelCase; HTTP and WebSocket fields use snake_case, as in the
specification's event envelope.

## Consequences

Deleting a connection can shorten a path. The UI says so, and undo restores it.
