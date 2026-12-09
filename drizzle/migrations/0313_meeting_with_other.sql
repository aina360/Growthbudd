-- A meeting with someone who is not a client, a lead or a family ("Other" on the
-- New meeting form): the person types who it is with. Such a meeting carries
-- neither investor_id nor lead_id, only with_name.

ALTER TABLE review_meetings ADD COLUMN IF NOT EXISTS with_name TEXT;

-- Was: exactly one of investor_id / lead_id (0010).
ALTER TABLE review_meetings
  DROP CONSTRAINT IF EXISTS review_meetings_subject_xor;
ALTER TABLE review_meetings
  ADD CONSTRAINT review_meetings_subject_xor
  CHECK (
    (investor_id IS NOT NULL AND lead_id IS NULL)
    OR (investor_id IS NULL AND lead_id IS NOT NULL)
    OR (investor_id IS NULL AND lead_id IS NULL AND NULLIF(btrim(with_name), '') IS NOT NULL)
  );
