-- 0339 — A custom field can be shown in the client's header.
--
-- Settings -> Custom fields -> "Show in header": a ticked client field has its
-- value drawn in the header of the client's page, beside the PAN. Additive
-- only: a running deploy that does not know this column ignores it.

ALTER TABLE custom_field_defs ADD COLUMN IF NOT EXISTS show_in_header boolean NOT NULL DEFAULT false;
