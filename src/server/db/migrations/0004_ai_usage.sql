-- AI cost ledger: one row per call, reserved for the worst case and then adjusted to the real number.
-- Deleting a user keeps the row and clears user_id, so cost already spent still counts toward the cap.
-- Must match src/server/db/schema.ts.

CREATE TABLE ai_usage (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT REFERENCES "user" ("id") ON DELETE SET NULL,
  request_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('reserved', 'done', 'failed')),
  reserved_neurons INTEGER NOT NULL CHECK (reserved_neurons > 0),
  actual_neurons INTEGER CHECK (actual_neurons >= 0),
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX ai_usage_user_request ON ai_usage (user_id, request_id);
CREATE INDEX ai_usage_created ON ai_usage (created_at);
