-- Monthly budget per category (PLAN 6.3), in USD cents. `category` is the category name,
-- as stored in expenses.category.
CREATE TABLE budgets (
  user_id INTEGER NOT NULL REFERENCES users(id),
  category TEXT NOT NULL,
  amount_usd_cents INTEGER NOT NULL CHECK (amount_usd_cents > 0),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, category)
);
