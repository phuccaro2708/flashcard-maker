-- The passage an AI card was made from, and whether it was found in the material. NULL: the card has no source.
-- Must match src/server/db/schema.ts. Only ADD COLUMN: rebuilding card would drop the trigger explanation_card_changed.
ALTER TABLE card ADD COLUMN source_quote TEXT;
ALTER TABLE card ADD COLUMN source_status TEXT;
