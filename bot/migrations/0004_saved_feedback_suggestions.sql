-- Deadline reminders for saved postings: sent once at <=7 days and once at <=1 day.
ALTER TABLE saved ADD COLUMN reminded_7 INTEGER NOT NULL DEFAULT 0;
ALTER TABLE saved ADD COLUMN reminded_1 INTEGER NOT NULL DEFAULT 0;

-- "Not relevant" taps, kept to tune matching later.
CREATE TABLE feedback (
  chat_id     INTEGER NOT NULL REFERENCES users(chat_id) ON DELETE CASCADE,
  posting_id  INTEGER NOT NULL REFERENCES postings(id) ON DELETE CASCADE,
  kind        TEXT    NOT NULL,            -- 'not_relevant'
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (chat_id, posting_id, kind)
);

-- /suggest: sources users would like added.
CREATE TABLE suggestions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id     INTEGER NOT NULL,
  text        TEXT    NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
