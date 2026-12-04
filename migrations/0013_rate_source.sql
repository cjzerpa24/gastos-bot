-- PLAN 8.9: where an expense's rate came from: explicit (t=), exact (own rate of the day),
-- bcv, recent (own rate of a previous day). NULL = saved before this column existed.
ALTER TABLE expenses ADD COLUMN rate_source TEXT;
