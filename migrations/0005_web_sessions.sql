-- Web dashboard sessions (PLAN Fase 7). Independent from the bot's `sessions`.
-- The cookie holds a random token; only its SHA-256 (hex) is stored.
CREATE TABLE web_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX idx_web_sessions_user ON web_sessions(user_id);
