-- Millisecond epoch timestamps are BIGINT, bounded to Number.MAX_SAFE_INTEGER so they stay exact JSON numbers.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('fan','admin')),
  created_at BIGINT NOT NULL DEFAULT (floor(extract(epoch FROM clock_timestamp()) * 1000))::bigint
    CHECK (created_at BETWEEN 0 AND 9007199254740991)
);

CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires BIGINT NOT NULL CHECK (expires BETWEEN 0 AND 9007199254740991)
);
CREATE INDEX sessions_expiry ON sessions(expires);
CREATE INDEX sessions_user ON sessions(user_id);

-- The single row is the match lock: step takes FOR UPDATE, predict takes FOR SHARE.
-- seq is advanced inside the step transaction, so committed deliveries are gap-free.
CREATE TABLE match_state (
  id TEXT PRIMARY KEY CHECK (id = 'demo'),
  max_overs INTEGER NOT NULL CHECK (max_overs BETWEEN 1 AND 50),
  seq BIGINT NOT NULL DEFAULT 0 CHECK (seq BETWEEN 0 AND 9007199254740991)
);

CREATE TABLE innings (
  id INTEGER PRIMARY KEY CHECK (id >= 1),
  state JSONB NOT NULL,
  summary JSONB
);

CREATE TABLE players (
  innings INTEGER NOT NULL REFERENCES innings(id),
  name TEXT NOT NULL,
  runs INTEGER NOT NULL,
  balls INTEGER NOT NULL,
  PRIMARY KEY (innings, name)
);

CREATE TABLE deliveries (
  seq BIGINT PRIMARY KEY CHECK (seq BETWEEN 1 AND 9007199254740991),
  innings INTEGER NOT NULL,
  payload JSON NOT NULL,
  commentary TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('rules','ai'))
);
CREATE INDEX deliveries_innings ON deliveries(innings);

CREATE TABLE predictions (
  innings INTEGER NOT NULL,
  over_no INTEGER NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bucket SMALLINT NOT NULL CHECK (bucket BETWEEN 0 AND 2),
  points INTEGER,
  PRIMARY KEY (innings, over_no, user_id)
);
CREATE INDEX predictions_scored ON predictions(innings) WHERE points IS NOT NULL;

CREATE TABLE messages (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  created_at BIGINT NOT NULL CHECK (created_at BETWEEN 0 AND 9007199254740991)
);

CREATE TABLE chat_attempts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at BIGINT NOT NULL CHECK (at BETWEEN 0 AND 9007199254740991)
);
CREATE INDEX attempts_time ON chat_attempts(at);
CREATE INDEX attempts_user ON chat_attempts(user_id, at);

-- insert_order replaces SQLite's rowid tie-break; an upsert keeps the original value, as rowid did.
CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  expires BIGINT CHECK (expires BETWEEN 0 AND 9007199254740991),
  created_at BIGINT NOT NULL CHECK (created_at BETWEEN 0 AND 9007199254740991),
  failures INTEGER NOT NULL DEFAULT 0,
  insert_order BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE
);
CREATE INDEX push_user ON push_subscriptions(user_id, created_at);
CREATE INDEX push_expiry ON push_subscriptions(expires) WHERE expires IS NOT NULL;
CREATE INDEX push_recent ON push_subscriptions(created_at DESC);

CREATE TABLE push_state (
  key TEXT PRIMARY KEY,
  value BIGINT NOT NULL CHECK (value BETWEEN 0 AND 9007199254740991)
);
INSERT INTO push_state(key, value) VALUES ('lastWicketSeq', 0);
