-- Per-user catalog (Decisiones 2026-12-02): own categories/methods and hidden base items.
CREATE TABLE custom_catalog_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('category', 'method')),
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,            -- compactName(name): lowercase, no accents/spaces
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, kind, name_key)
);

CREATE TABLE hidden_catalog_items (
  user_id INTEGER NOT NULL REFERENCES users(id),
  code TEXT NOT NULL,                -- base code (c1..c14, m1..m10)
  PRIMARY KEY (user_id, code)
);
