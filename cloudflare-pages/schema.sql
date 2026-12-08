CREATE TABLE IF NOT EXISTS suite_rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  open INTEGER NOT NULL CHECK (open IN (0, 1)),
  last_seen INTEGER NOT NULL,
  data TEXT NOT NULL,
  etag TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS suite_published_rooms
  ON suite_rooms (name, id, last_seen) WHERE open = 1 AND last_seen > 0;

CREATE TABLE IF NOT EXISTS suite_rate_limits (
  key TEXT PRIMARY KEY,
  minute INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS suite_rate_limits_minute ON suite_rate_limits (minute);