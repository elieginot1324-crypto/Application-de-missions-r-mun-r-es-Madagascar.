-- MADAGASCAR EARN V2: durable client-to-admin job request records.
-- Additive and safe when the table already exists (as in the inspected Preview D1).
CREATE TABLE IF NOT EXISTS job_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT,
  description TEXT NOT NULL,
  proposed_budget_ariary INTEGER NOT NULL CHECK (proposed_budget_ariary >= 1000),
  deadline_date TEXT,
  status TEXT NOT NULL DEFAULT 'received'
    CHECK (status IN ('received','in_discussion','proposal_sent','accepted','declined','converted')),
  admin_note TEXT,
  agreed_budget_ariary INTEGER CHECK (agreed_budget_ariary IS NULL OR agreed_budget_ariary >= 1000),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_job_requests_client_created
  ON job_requests(client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_job_requests_status_created
  ON job_requests(status, created_at);
