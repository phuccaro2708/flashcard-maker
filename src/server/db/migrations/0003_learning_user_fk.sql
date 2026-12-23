-- Adds the foreign key user_id → "user"(id) ON DELETE CASCADE to the 5 learning tables.
-- SQLite cannot add a foreign key with ALTER, so the tables are rebuilt: copy into temporary tables without constraints,
-- drop the old tables from child to parent, create the new ones, copy back from parent to child. No row ever violates a foreign key.
-- Rows whose user_id belongs to no user are dropped: no route writes yet, so they can only be local junk.
-- Must match src/server/db/schema.ts.

CREATE TABLE tmp_deck AS SELECT * FROM deck;
CREATE TABLE tmp_card AS SELECT * FROM card;
CREATE TABLE tmp_card_state AS SELECT * FROM card_state;
CREATE TABLE tmp_review_batch AS SELECT * FROM review_batch;
CREATE TABLE tmp_daily_stat AS SELECT * FROM daily_stat;

DROP TABLE card_state;
DROP TABLE card;
DROP TABLE deck;
DROP TABLE review_batch;
DROP TABLE daily_stat;

CREATE TABLE deck (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE UNIQUE INDEX deck_id_user ON deck (id, user_id);
CREATE INDEX deck_user ON deck (user_id);

-- Composite foreign keys also CASCADE, so deleting a user removes both decks and cards, whatever order SQLite uses.
CREATE TABLE card (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  deck_id TEXT NOT NULL,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  FOREIGN KEY (deck_id, user_id) REFERENCES deck (id, user_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX card_id_user ON card (id, user_id);
CREATE INDEX card_user_deck ON card (user_id, deck_id);

CREATE TABLE card_state (
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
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
  FOREIGN KEY (card_id, user_id) REFERENCES card (id, user_id) ON DELETE CASCADE
);

CREATE TABLE review_batch (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  local_day TEXT NOT NULL,
  review_count INTEGER NOT NULL,
  reviews TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX review_batch_user_day ON review_batch (user_id, local_day);

CREATE TABLE daily_stat (
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  local_day TEXT NOT NULL,
  xp INTEGER NOT NULL DEFAULT 0,
  review_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, local_day)
);

INSERT INTO deck SELECT * FROM tmp_deck WHERE user_id IN (SELECT id FROM "user");
INSERT INTO card SELECT * FROM tmp_card WHERE user_id IN (SELECT id FROM "user");
INSERT INTO card_state SELECT * FROM tmp_card_state WHERE user_id IN (SELECT id FROM "user");
INSERT INTO review_batch SELECT * FROM tmp_review_batch WHERE user_id IN (SELECT id FROM "user");
INSERT INTO daily_stat SELECT * FROM tmp_daily_stat WHERE user_id IN (SELECT id FROM "user");

DROP TABLE tmp_deck;
DROP TABLE tmp_card;
DROP TABLE tmp_card_state;
DROP TABLE tmp_review_batch;
DROP TABLE tmp_daily_stat;
