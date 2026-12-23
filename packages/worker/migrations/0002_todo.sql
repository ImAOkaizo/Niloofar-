-- Todo lists schema for Niloofar (Milestone 10).
-- Safe to apply once on an existing database; does not touch existing tables.
-- todo_lists.id uses AUTOINCREMENT so list IDs are never reused while lists remain;
-- numbering restarts at 1 via sqlite_sequence only when todo_lists becomes empty.
-- todo_items.id is the task number INSIDE its list (1..n), NOT a global id.
-- The primary key of todo_items is (list_id, id).
-- todo_lists.next_item_id persists the monotonic per-list counter (never MAX(id)+1),
-- so task numbers are never reused even after deleting the last task in a list.
-- ON DELETE CASCADE removes child items automatically; D1Storage also deletes items explicitly.

CREATE TABLE IF NOT EXISTS todo_lists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  due_date TEXT NULL,
  next_item_id INTEGER NOT NULL DEFAULT 1,
  completed_at TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_todo_lists_completed_at ON todo_lists (completed_at);

CREATE TABLE IF NOT EXISTS todo_items (
  list_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  text TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (list_id, id),
  FOREIGN KEY (list_id) REFERENCES todo_lists(id) ON DELETE CASCADE
);
