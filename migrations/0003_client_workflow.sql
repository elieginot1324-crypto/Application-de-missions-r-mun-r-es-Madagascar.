-- MADAGASCAR EARN V2: client request workflow foundation.
-- Safe additive migration: preserves all existing requests, missions, wallets and users.

ALTER TABLE missions
ADD COLUMN job_request_id INTEGER REFERENCES job_requests(id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_missions_job_request
ON missions(job_request_id)
WHERE job_request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS client_admin_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('client', 'admin')),
  message TEXT NOT NULL CHECK (length(trim(message)) BETWEEN 1 AND 3000),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  read_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_client_admin_messages_thread
ON client_admin_messages(client_id, id);

CREATE INDEX IF NOT EXISTS idx_client_admin_messages_unread
ON client_admin_messages(client_id, sender_role, read_at);
