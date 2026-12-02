-- Daily "¿Tasa de hoy?" reminder, on by default (PLAN 4.2).
ALTER TABLE users ADD COLUMN rate_reminder INTEGER NOT NULL DEFAULT 1;
