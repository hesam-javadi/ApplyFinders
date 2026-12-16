-- ApplyFinders bot schema. Apply with:
--   npx wrangler d1 migrations apply applyfinders --local    (dev)
--   npx wrangler d1 migrations apply applyfinders --remote   (production)
-- Only the Telegram chat id is stored about a person; no names or usernames.

CREATE TABLE users (
  chat_id         INTEGER PRIMARY KEY,
  step            TEXT    NOT NULL DEFAULT 'levels',   -- onboarding/editing state
  onboarded       INTEGER NOT NULL DEFAULT 0,
  paused          INTEGER NOT NULL DEFAULT 0,
  digest_mode     TEXT    NOT NULL DEFAULT 'daily',    -- instant | daily | weekly
  created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  last_digest_at  TEXT
);

CREATE TABLE profiles (
  chat_id               INTEGER PRIMARY KEY REFERENCES users(chat_id) ON DELETE CASCADE,
  levels                TEXT    NOT NULL DEFAULT '[]',  -- JSON array of level codes
  fields                TEXT    NOT NULL DEFAULT '[]',  -- area ("cs") or sub-field ("cs.ml") codes
  keywords              TEXT    NOT NULL DEFAULT '[]',
  exclude_keywords      TEXT    NOT NULL DEFAULT '[]',
  countries             TEXT    NOT NULL DEFAULT '[]',  -- ISO codes; empty = anywhere
  funded_only           INTEGER NOT NULL DEFAULT 0,
  min_days_to_deadline  INTEGER NOT NULL DEFAULT 7
);

-- Used from Phase 3 on (collector ingest, matching, sending).
CREATE TABLE postings (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id      TEXT NOT NULL,
  external_id    TEXT NOT NULL,
  url            TEXT NOT NULL,
  title          TEXT NOT NULL,
  institution    TEXT,
  country        TEXT,
  city           TEXT,
  level          TEXT NOT NULL DEFAULT '[]',
  fields         TEXT NOT NULL DEFAULT '[]',
  keywords       TEXT NOT NULL DEFAULT '[]',
  funded         INTEGER,
  deadline       TEXT,
  posted_at      TEXT,
  description    TEXT NOT NULL DEFAULT '',
  fingerprint    TEXT NOT NULL UNIQUE,
  first_seen_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (source_id, external_id)
);

CREATE TABLE queue (
  chat_id     INTEGER NOT NULL REFERENCES users(chat_id) ON DELETE CASCADE,
  posting_id  INTEGER NOT NULL REFERENCES postings(id) ON DELETE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (chat_id, posting_id)
);

CREATE TABLE sent_log (
  chat_id     INTEGER NOT NULL REFERENCES users(chat_id) ON DELETE CASCADE,
  posting_id  INTEGER NOT NULL REFERENCES postings(id) ON DELETE CASCADE,
  sent_at     TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (chat_id, posting_id)
);

CREATE TABLE saved (
  chat_id     INTEGER NOT NULL REFERENCES users(chat_id) ON DELETE CASCADE,
  posting_id  INTEGER NOT NULL REFERENCES postings(id) ON DELETE CASCADE,
  saved_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (chat_id, posting_id)
);

CREATE TABLE sources_health (
  source_id             TEXT PRIMARY KEY,
  last_ok_at            TEXT,
  last_error            TEXT,
  items_last_run        INTEGER NOT NULL DEFAULT 0,
  consecutive_failures  INTEGER NOT NULL DEFAULT 0
);
