-- PLAN 8.6.3: daily per-user usage counters (e.g. receipt OCR reads). day = Caracas date.
CREATE TABLE usage_counters (
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind    TEXT NOT NULL,
  day     TEXT NOT NULL,
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, kind, day)
);
