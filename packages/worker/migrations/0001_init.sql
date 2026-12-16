-- Initial D1 schema for Niloofar 2.0 (PLAN.md section 8).
-- AUTOINCREMENT ensures reminder IDs are never reused after deletes.

CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  due_at TEXT NOT NULL,
  lead_min INTEGER NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reminders_due_at ON reminders (due_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deliveries (
  reminder_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  channel TEXT NOT NULL,
  delivered_at TEXT NOT NULL,
  PRIMARY KEY (reminder_id, kind, channel)
);

CREATE TABLE IF NOT EXISTS sessions (
  chat_id TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
