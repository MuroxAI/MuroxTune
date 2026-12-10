CREATE TABLE IF NOT EXISTS licenses (
  code_hash TEXT PRIMARY KEY,
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds >= 0),
  state TEXT NOT NULL DEFAULT 'unused' CHECK (state IN ('unused', 'active', 'expired', 'revoked')),
  created_at INTEGER NOT NULL,
  activated_at INTEGER,
  expires_at INTEGER,
  device_hash TEXT,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS licenses_state_created ON licenses(state, created_at DESC);