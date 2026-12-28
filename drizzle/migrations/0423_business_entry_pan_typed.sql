-- A PAN typed on a Business Entry (feature flag businessEntryPan, 2026-12-28): the
-- box fills from the client's profile and may be typed over, or typed where there is
-- none. Only a PAN that differs from the client's own is stored here; NULL means
-- "read it from the client's record". Nullable, no default, so no existing row changes.
ALTER TABLE business_entries ADD COLUMN IF NOT EXISTS pan text;
