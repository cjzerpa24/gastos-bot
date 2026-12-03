-- Initial schema (docs/PLAN.md §3).
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_user_id INTEGER NOT NULL UNIQUE,
  email TEXT UNIQUE,
  phone TEXT UNIQUE,                 -- E.164
  phone_verified INTEGER NOT NULL DEFAULT 0,
  password_hash TEXT NOT NULL,       -- base64
  password_salt TEXT NOT NULL,       -- base64
  password_iterations INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,               -- crypto.randomUUID()
  user_id INTEGER NOT NULL REFERENCES users(id),
  telegram_user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX idx_sessions_tg ON sessions(telegram_user_id, expires_at);

CREATE TABLE auth_attempts (
  key TEXT NOT NULL,                 -- 'tg:<id>' o 'id:<email|phone>'
  attempted_at TEXT NOT NULL DEFAULT (datetime('now')),
  success INTEGER NOT NULL
);
CREATE INDEX idx_attempts_key ON auth_attempts(key, attempted_at);

CREATE TABLE conversations (         -- estado de flujos de varios pasos (nunca claves en texto plano)
  telegram_user_id INTEGER PRIMARY KEY,
  flow TEXT NOT NULL,                -- 'register' | 'login' | 'change_password' | 'expense_draft' | ...
  step TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',   -- JSON
  expires_at TEXT NOT NULL
);

CREATE TABLE expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  spent_on TEXT NOT NULL,            -- YYYY-MM-DD (America/Caracas)
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('USD','VES')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  rate_milli INTEGER,                -- VES por USD × 1000
  amount_usd_cents INTEGER,
  amount_ves_cents INTEGER,
  payment_method TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pagado' CHECK (status IN ('Pagado','Pendiente','Parcial','Anulado')),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_expenses_user_month ON expenses(user_id, spent_on);

CREATE TABLE rates (
  user_id INTEGER NOT NULL REFERENCES users(id),
  rate_date TEXT NOT NULL,           -- YYYY-MM-DD
  rate_milli INTEGER NOT NULL CHECK (rate_milli > 0),
  source TEXT NOT NULL DEFAULT 'manual',
  PRIMARY KEY (user_id, rate_date)
);
