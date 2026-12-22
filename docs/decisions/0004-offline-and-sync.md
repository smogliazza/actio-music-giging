# ADR-0004: Local first, explicit sync, no CRDT

Status: accepted

- Dexie/IndexedDB is the primary store for the editor. An account is an optional destination.
- `vite-plugin-pwa` (Workbox) precaches the app shell. Without it, a reload while offline shows a
  browser error even though the user's data is on the device. A hand-written service worker was
  rejected because it would need its own asset manifest and update logic.
- Each local record keeps the document, a local change counter, and the last server revision it was
  based on. A save sends that base revision; the server accepts it only if it is still current.
- On conflict nothing is overwritten. The user chooses between keeping their version as the next
  revision, taking the cloud version, or keeping both (theirs becomes a separate diagram).
- The interface distinguishes: unsaved, saved on this device, syncing, synced, offline, conflict
  and error.
