-- Manual client payment verification for MVola / Airtel Money.
-- This records evidence only; it never initiates or moves money.
CREATE TABLE IF NOT EXISTS client_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_request_id INTEGER NOT NULL REFERENCES job_requests(id) ON DELETE CASCADE,
  client_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('mvola','airtel_money')),
  amount_ariary INTEGER NOT NULL CHECK (amount_ariary >= 1000),
  payer_phone TEXT,
  transaction_reference TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected')),
  admin_note TEXT,
  recorded_by INTEGER NOT NULL REFERENCES users(id),
  confirmed_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  confirmed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_client_payments_method_reference
  ON client_payments(payment_method, transaction_reference);
CREATE INDEX IF NOT EXISTS idx_client_payments_request_created
  ON client_payments(job_request_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_client_payments_status
  ON client_payments(status, created_at);
-- A request may have only one confirmed payment, even if two Admin actions race.
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_confirmed_payment_per_request
  ON client_payments(job_request_id) WHERE status = 'confirmed';
