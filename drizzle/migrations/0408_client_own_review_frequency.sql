-- A family member may keep their own review frequency (2026-12-25). The value is
-- the family it overrides: it applies only while the client is in that family, so
-- moving to another family follows the new one without any clean-up.
ALTER TABLE investors ADD COLUMN IF NOT EXISTS own_review_family_id uuid;
