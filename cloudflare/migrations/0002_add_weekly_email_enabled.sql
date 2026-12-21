-- Phase 3: Add opt-in flag for weekly coach email digest delivery (with quiet-week gate).
ALTER TABLE user_preferences ADD COLUMN weekly_email_enabled INTEGER NOT NULL DEFAULT 1;
