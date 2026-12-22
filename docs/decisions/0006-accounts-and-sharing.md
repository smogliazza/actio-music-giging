# ADR-0006: Server-managed sessions and token-based unlisted links

Status: accepted

- Passwords use Argon2id (`argon2` crate, OWASP parameters). Google sign-in uses the
  `openidconnect` crate with PKCE, state and nonce. It is disabled until credentials are configured.
- Sessions are random 256-bit tokens in `HttpOnly; Secure; SameSite=Lax` cookies. Only a SHA-256
  hash is stored, so a database leak does not expose live sessions.
- CSRF: state-changing requests must carry an allowed `Origin` and an `X-Requested-With` header,
  which a cross-site form cannot set. This adds to SameSite rather than relying on it.
- A Google identity is linked to an existing password account only if that account's email address
  is already verified. Otherwise somebody could pre-register another person's address and keep
  access.
- **Unlisted links use a separate random token, not the diagram ID.** Copies publish their source ID
  as provenance, so an ID-based link would leak. Making a diagram private revokes the token.
- Requests for a resource the caller may not see return 404, the same as a missing one.
- **Retention:** deleting a diagram removes it and all its revisions at once and closes its Jam
  sessions. Copies are separate records and stay. Deleting an account does this for every diagram.
- Ratings and reviews are not implemented: the specification requires moderation and abuse
  reporting first.
