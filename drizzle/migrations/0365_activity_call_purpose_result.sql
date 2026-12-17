-- 0365 — Calls get a purpose and a result (2026-12-16).
--
-- "Log a call" is a page of its own now, like a task or a meeting, and asks
-- why the call was made (purpose) and what the client said (result). Both are
-- optional text; existing rows stay as they are. Additive only.
ALTER TABLE activities ADD COLUMN IF NOT EXISTS purpose text;
ALTER TABLE activities ADD COLUMN IF NOT EXISTS result text;
