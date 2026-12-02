-- Phase 2B: Add Lichess account binding on existing databases.
-- (mistake_cards is idempotently created by schema.sql.)
ALTER TABLE users ADD COLUMN lichess_username TEXT DEFAULT '';
