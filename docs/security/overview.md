# Security

## What is protected, and how

| Risk                             | Defence                                                                                                                                   |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Stolen database                  | Argon2id passwords. Sessions, mailed links and guest passes are stored only as hashes. Share links are not (see below).                   |
| Password guessing                | Limits per address and per account. Unknown accounts take the same time and give the same answer.                                         |
| Claiming someone else's address  | An address must be confirmed, and confirming does not sign in. If Google proves the address, an unconfirmed password for it is discarded. |
| Forged requests from other sites | SameSite cookies, a required custom header and an origin check, also on WebSocket connections.                                            |
| Script injection                 | A strict content security policy with no inline scripts. User text is only ever rendered as text.                                         |
| Reading other people's work      | Every query filters by owner or visibility. Refusals look like missing items.                                                             |
| Jam session abuse                | Random codes, limited attempts, passes valid for one session, role checks on every command, size and rate limits.                         |
| Tampered documents               | The server parses strictly and validates everything again. SQL is always parameterised.                                                   |
| Database misuse by the API       | It connects as a role that cannot change the schema.                                                                                      |

Changing a password signs out every session. Signing out, or ending a session, also ends open Jam
connections within 20 seconds. Security-relevant actions are recorded in `audit_log` for a year,
without secrets or addresses.

Imported sounds stay in the browser. They are decoded by the browser's own audio decoder, limited in
size and length, and never uploaded.

## Known limits

- **Share links are stored in readable form**, because the owner must be able to see them again.
  Someone with the database could open unlisted diagrams, which they could read there anyway.
- **Rate limits live in memory.** They reset when the API restarts, and suit a single process.
- **Styles may be inline** (`style-src 'unsafe-inline'`), which the graph and dialogs need.
- **Anyone with a Jam code can join** and see the names of the others. End the session to stop that.
- Backups are not encrypted. Protect the place where they are stored.
- There is no moderation of public titles or names yet, so there are no reviews or ratings either.

## What is deleted, and when

| Data                                      | Removed                                                         |
| ----------------------------------------- | --------------------------------------------------------------- |
| A deleted diagram and its revisions       | At once. Copies made by others stay, with their attribution.    |
| A deleted account and everything it owned | At once, apart from audit entries, which hold only its ID.      |
| Accounts never confirmed                  | After 7 days                                                    |
| Closed Jam sessions and guest names       | After 7 days. Sessions unused for 12 hours close by themselves. |
| Backups                                   | After 14 days by default, so deleted data can last that long.   |
