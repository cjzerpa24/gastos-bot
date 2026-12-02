-- Per-user expense numbers (#1, #2… for each user) instead of the global id (Decisiones 2026-12-02).
-- users.expense_seq is the last number handed out; numbers are never reused after a delete.
ALTER TABLE users ADD COLUMN expense_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE expenses ADD COLUMN user_seq INTEGER;

-- One-time backfill: number existing expenses per user in creation order.
UPDATE expenses SET user_seq = (
  SELECT COUNT(*) FROM expenses e2 WHERE e2.user_id = expenses.user_id AND e2.id <= expenses.id
);
UPDATE users SET expense_seq = (
  SELECT COALESCE(MAX(user_seq), 0) FROM expenses WHERE expenses.user_id = users.id
);

CREATE UNIQUE INDEX idx_expenses_user_seq ON expenses(user_id, user_seq);
