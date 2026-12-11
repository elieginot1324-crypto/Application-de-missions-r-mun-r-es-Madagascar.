-- MADAGASCAR EARN V2 — worker referral codes
-- Take a Cloudflare D1 Time Travel restore point before applying.
-- Apply once to Production D1 only after reviewing and approving the release.
ALTER TABLE users ADD COLUMN referral_code TEXT;
CREATE UNIQUE INDEX idx_users_referral_code_unique ON users(referral_code) WHERE referral_code IS NOT NULL;
