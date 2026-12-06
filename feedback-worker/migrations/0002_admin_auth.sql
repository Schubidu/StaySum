CREATE TABLE IF NOT EXISTS admin_login (
  state_hash TEXT PRIMARY KEY, browser_hash TEXT NOT NULL, verifier TEXT NOT NULL, nonce TEXT NOT NULL,
  origin TEXT NOT NULL, client_id TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_login_expiry ON admin_login(expires);
CREATE INDEX IF NOT EXISTS admin_login_browser ON admin_login(browser_hash);
CREATE TABLE IF NOT EXISTS admin_sessions (
  session_hash TEXT PRIMARY KEY, origin TEXT NOT NULL, client_id TEXT NOT NULL,
  can_review INTEGER NOT NULL CHECK(can_review IN (0,1)), expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_sessions_expiry ON admin_sessions(expires);
