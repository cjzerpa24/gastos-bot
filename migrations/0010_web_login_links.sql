-- One-time links from the bot that open the web dashboard already signed in (PLAN 7.13).
-- Same shape as password_resets: only the SHA-256 (hex) of the token is stored; 5 minutes; single use.
CREATE TABLE web_login_links (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX idx_web_login_links_user ON web_login_links(user_id);
