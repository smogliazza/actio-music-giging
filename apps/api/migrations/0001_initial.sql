-- SPDX-License-Identifier: Apache-2.0
CREATE TABLE users (
    id uuid PRIMARY KEY,
    email text NOT NULL,
    display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 80),
    -- NULL for accounts that only sign in with Google.
    password_hash text,
    google_subject text UNIQUE,
    email_verified_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

-- Only hashes of bearer tokens are stored, here and in the tables below.
CREATE TABLE sessions (
    token_hash bytea PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE email_tokens (
    token_hash bytea PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    purpose text NOT NULL CHECK (purpose IN ('verify', 'reset')),
    expires_at timestamptz NOT NULL
);
CREATE INDEX email_tokens_user_idx ON email_tokens (user_id);

CREATE TABLE oauth_flows (
    state_hash bytea PRIMARY KEY,
    nonce text NOT NULL,
    pkce_verifier text NOT NULL,
    expires_at timestamptz NOT NULL
);

CREATE TABLE diagrams (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unlisted', 'public')),
    share_token text UNIQUE,
    current_revision integer NOT NULL CHECK (current_revision >= 1),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    -- Provenance is a record, not a reference: the source may be deleted.
    source_diagram_id uuid,
    source_revision integer,
    -- Copied out of the current document for listing and search.
    title text NOT NULL,
    key_tonic text NOT NULL,
    key_mode text NOT NULL,
    bpm double precision NOT NULL,
    meter text NOT NULL,
    genre text NOT NULL,
    style text NOT NULL,
    difficulty text,
    tags text[] NOT NULL,
    instruments text[] NOT NULL,
    CHECK ((visibility = 'unlisted') = (share_token IS NOT NULL))
);
CREATE INDEX diagrams_owner_idx ON diagrams (owner_id, updated_at DESC);
CREATE INDEX diagrams_public_idx ON diagrams (published_at DESC) WHERE visibility = 'public';

-- Immutable: rows are inserted and deleted, never updated.
CREATE TABLE diagram_versions (
    diagram_id uuid NOT NULL REFERENCES diagrams ON DELETE CASCADE,
    revision integer NOT NULL CHECK (revision >= 1),
    schema_version integer NOT NULL,
    document jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (diagram_id, revision)
);

CREATE TABLE bookmarks (
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    diagram_id uuid NOT NULL REFERENCES diagrams ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, diagram_id)
);
CREATE INDEX bookmarks_diagram_idx ON bookmarks (diagram_id);

CREATE TABLE jam_sessions (
    id uuid PRIMARY KEY,
    code text NOT NULL,
    director_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    diagram_id uuid NOT NULL,
    diagram_revision integer NOT NULL,
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
    sequence bigint NOT NULL DEFAULT 0,
    state_version bigint NOT NULL DEFAULT 0,
    state jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_activity_at timestamptz NOT NULL DEFAULT now(),
    closed_at timestamptz,
    FOREIGN KEY (diagram_id, diagram_revision) REFERENCES diagram_versions (diagram_id, revision) ON DELETE CASCADE
);
CREATE UNIQUE INDEX jam_sessions_active_code ON jam_sessions (code) WHERE status = 'active';
CREATE INDEX jam_sessions_director_idx ON jam_sessions (director_id) WHERE status = 'active';
CREATE INDEX jam_sessions_diagram_idx ON jam_sessions (diagram_id, diagram_revision);

-- Guests only. The director is identified by their account session.
CREATE TABLE jam_participants (
    id uuid PRIMARY KEY,
    session_id uuid NOT NULL REFERENCES jam_sessions ON DELETE CASCADE,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
    token_hash bytea NOT NULL UNIQUE,
    joined_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jam_participants_session_idx ON jam_participants (session_id);

-- Security-relevant actions. No foreign key: entries outlive the account.
CREATE TABLE audit_log (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    at timestamptz NOT NULL DEFAULT now(),
    action text NOT NULL,
    user_id uuid,
    subject text
);
