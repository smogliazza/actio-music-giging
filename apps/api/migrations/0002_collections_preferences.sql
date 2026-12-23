-- SPDX-License-Identifier: Apache-2.0
-- Private groupings of one's own and other people's public diagrams.
CREATE TABLE collections (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX collections_owner_idx ON collections (owner_id);

CREATE TABLE collection_items (
    collection_id uuid NOT NULL REFERENCES collections ON DELETE CASCADE,
    diagram_id uuid NOT NULL REFERENCES diagrams ON DELETE CASCADE,
    added_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (collection_id, diagram_id)
);
CREATE INDEX collection_items_diagram_idx ON collection_items (diagram_id);

-- Display preferences that follow the person. NULL until first saved.
ALTER TABLE users ADD COLUMN preferences jsonb;
