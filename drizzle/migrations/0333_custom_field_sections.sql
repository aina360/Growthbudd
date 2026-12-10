-- A custom field can sit under a heading of the firm's choosing on the client / lead page
-- (null = the default "Custom fields"). Additive; the table already has its RLS policy (0166).
ALTER TABLE custom_field_defs ADD COLUMN IF NOT EXISTS section text;
