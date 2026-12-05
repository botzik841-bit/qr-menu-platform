CREATE TABLE IF NOT EXISTS login_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  blocked_until TEXT
);
CREATE INDEX IF NOT EXISTS idx_login_rate_limits_blocked ON login_rate_limits(blocked_until);
