-- Learning tables. Must match src/server/db/schema.ts.
-- Times are in milliseconds. user_id has no foreign key yet because the user table comes in a later migration.
-- Composite foreign keys (id, user_id) keep cards and review states from pointing at data of another user.

CREATE TABLE deck (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE UNIQUE INDEX deck_id_user ON deck (id, user_id);
CREATE INDEX deck_user ON deck (user_id);

CREATE TABLE card (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  deck_id TEXT NOT NULL,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  FOREIGN KEY (deck_id, user_id) REFERENCES deck (id, user_id)
);
CREATE UNIQUE INDEX card_id_user ON card (id, user_id);
CREATE INDEX card_user_deck ON card (user_id, deck_id);

CREATE TABLE card_state (
  user_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  due INTEGER NOT NULL,
  stability REAL NOT NULL,
  difficulty REAL NOT NULL,
  scheduled_days INTEGER NOT NULL,
  learning_steps INTEGER NOT NULL,
  reps INTEGER NOT NULL,
  lapses INTEGER NOT NULL,
  state INTEGER NOT NULL,
  last_review INTEGER,
  fsrs_version INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, card_id),
  FOREIGN KEY (card_id, user_id) REFERENCES card (id, user_id)
);

CREATE TABLE review_batch (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  local_day TEXT NOT NULL,
  review_count INTEGER NOT NULL,
  reviews TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX review_batch_user_day ON review_batch (user_id, local_day);

CREATE TABLE daily_stat (
  user_id TEXT NOT NULL,
  local_day TEXT NOT NULL,
  xp INTEGER NOT NULL DEFAULT 0,
  review_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, local_day)
);
