-- One active worker per mission, with a replacement history and manually tracked pay.
-- No automatic transfer is performed by this schema.
CREATE TABLE IF NOT EXISTS mission_worker_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mission_id INTEGER NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  worker_id INTEGER NOT NULL REFERENCES users(id),
  assigned_by INTEGER NOT NULL REFERENCES users(id),
  worker_pay_ariary INTEGER NOT NULL CHECK (worker_pay_ariary >= 0),
  status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned','replaced','completed')),
  payout_status TEXT NOT NULL DEFAULT 'not_due' CHECK (payout_status IN ('not_due','due','paid')),
  payout_reference TEXT,
  admin_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT,
  paid_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_worker_per_mission
  ON mission_worker_assignments(mission_id) WHERE status = 'assigned';
CREATE INDEX IF NOT EXISTS idx_worker_assignments_worker
  ON mission_worker_assignments(worker_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_worker_assignments_mission
  ON mission_worker_assignments(mission_id, created_at DESC);
-- Legacy missions must not advertise multiple worker slots under the new policy.
UPDATE missions SET workers_needed = 1 WHERE workers_needed IS NULL OR workers_needed <> 1;
