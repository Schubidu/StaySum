CREATE TABLE IF NOT EXISTS training_quarantine (example TEXT PRIMARY KEY, received_day TEXT NOT NULL DEFAULT (date('now')), status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')));
CREATE INDEX IF NOT EXISTS training_quarantine_day ON training_quarantine(received_day);
