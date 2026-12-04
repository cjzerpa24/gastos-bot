-- PLAN 8.2: one row per scheduled job run, for idempotency and alerts.
-- run_key: Caracas date (YYYY-MM-DD), a month (YYYY-MM) or YYYY-MM:<user_id> for per-user marks.
CREATE TABLE job_runs (
  job         TEXT NOT NULL,
  run_key     TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('running', 'ok', 'error')),
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  detail      TEXT,
  PRIMARY KEY (job, run_key)
);
