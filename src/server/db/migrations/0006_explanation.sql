-- AI explanation for each card. Kept long term so reopening costs nothing; "explain again" overwrites it.
-- Must match src/server/db/schema.ts.
-- Composite foreign key (card_id, user_id) as in card_state: cannot point at a card of another user, and is deleted with the card.

CREATE TABLE explanation (
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  card_id TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, card_id),
  FOREIGN KEY (card_id, user_id) REFERENCES card (id, user_id) ON DELETE CASCADE
);

-- Editing the content of a card or soft-deleting it removes the old explanation, whichever path the change takes.
CREATE TRIGGER explanation_card_changed AFTER UPDATE OF front, back, deleted_at ON card
WHEN old.front IS NOT new.front OR old.back IS NOT new.back OR new.deleted_at IS NOT NULL
BEGIN
  DELETE FROM explanation WHERE user_id = old.user_id AND card_id = old.id;
END;
