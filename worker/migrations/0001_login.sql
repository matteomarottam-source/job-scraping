-- Who may enter, their open sessions, and what happened at the door.
-- Personal data (preferences, applications, notes) is not here: it stays in each person's browser.

CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  google_sub    TEXT UNIQUE,                 -- Google's fixed account id; the email can change
  email         TEXT NOT NULL,
  name          TEXT,
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  active        INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at    INTEGER NOT NULL,            -- unix seconds
  last_login_at INTEGER
);

-- Only the SHA-256 of the cookie's random value: reading this table does not let anyone in.
CREATE TABLE sessions (
  id_hash    TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_by_user ON sessions(user_id);

-- Logins, refusals and admin actions. Never tokens, cookies or the email of who was refused.
CREATE TABLE security_log (
  id      INTEGER PRIMARY KEY,
  at      INTEGER NOT NULL,
  event   TEXT NOT NULL,
  user_id INTEGER,
  detail  TEXT
);
CREATE INDEX security_log_by_time ON security_log(at);
