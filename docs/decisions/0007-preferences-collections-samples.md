# 0007: What follows the account, and what stays on the device

Status: accepted

## Decision

- **Language and chord notation follow the account.** Theme, metronome and pad settings belong to a
  device: a phone on stage and a laptop at home need different ones. A choice the server has not
  confirmed wins over what the server holds. An unsent choice is lost if the page is closed first.
- **Collections are private and grant no access.** They hold references. A diagram that stops being
  public disappears from other people's collections, and returns if it is published again.
- **Imported pad sounds stay in the browser's database.** They are not part of a diagram, a shared
  link or a backup of the server. Another device plays the chosen built-in sound.

## Why

Uploading recordings would need object storage, quotas and a way to handle copyright complaints. None
of these is needed to rehearse with a sound of one's own.

## Consequences

Clearing the browser's data removes imported sounds. One recording serves every note by changing its
speed, so notes far from the recorded one sound less natural.
