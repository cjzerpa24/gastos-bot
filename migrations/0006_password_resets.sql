-- One-time password reset links sent through Telegram from the web "¿Olvidaste tu clave?".
-- Only the SHA-256 (hex) of the token is stored. Tokens live 15 minutes and are single use.
CREATE TABLE password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX idx_password_resets_user ON password_resets(user_id);
