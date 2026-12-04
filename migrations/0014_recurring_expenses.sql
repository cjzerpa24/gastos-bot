-- PLAN 9.1: recurring expense templates and their occurrences.
CREATE TABLE recurring_expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  payment_method TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('USD','VES')),
  amount_cents INTEGER,                         -- NULL = variable amount
  frequency TEXT NOT NULL CHECK (frequency IN ('monthly','semimonthly','weekly','yearly')),
  day_of_month INTEGER,                         -- monthly, yearly and first day of semimonthly; 0 = last
  second_day_of_month INTEGER,                  -- semimonthly; 0 = last day
  weekday INTEGER,                              -- weekly: 1 = Monday … 7 = Sunday
  month_of_year INTEGER,                        -- yearly
  mode TEXT NOT NULL DEFAULT 'confirm' CHECK (mode IN ('confirm','auto')),
  remind_days_before INTEGER NOT NULL DEFAULT 0 CHECK (remind_days_before BETWEEN 0 AND 7),
  start_date TEXT NOT NULL,
  end_date TEXT,
  paused INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (amount_cents IS NULL OR amount_cents > 0),
  CHECK (NOT (amount_cents IS NULL AND mode = 'auto'))
);
CREATE INDEX idx_recurring_user ON recurring_expenses(user_id, paused);

CREATE TABLE recurring_occurrences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recurring_id INTEGER NOT NULL REFERENCES recurring_expenses(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','skipped')),
  expense_id INTEGER,                           -- expenses.id of the expense created
  reminded_at TEXT,
  followup_at TEXT,                             -- 3-day follow-up (once)
  resolved_at TEXT,
  UNIQUE (recurring_id, due_date)               -- idempotent generation
);
CREATE INDEX idx_occ_user_status ON recurring_occurrences(user_id, status, due_date);

ALTER TABLE expenses ADD COLUMN recurring_id INTEGER;  -- no FK: the expense outlives its template
