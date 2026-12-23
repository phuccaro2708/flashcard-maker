-- AI results are kept for 24 hours, so after a lost connection a resend still gets them without another charged request.
-- Must match src/server/db/schema.ts.
ALTER TABLE ai_usage ADD COLUMN result TEXT;
