-- "Show only when": a custom field can appear only while another custom field of
-- the same module holds one of the chosen answers, e.g. {"field": "cf_client_type", "in": ["NRI"]}.
-- NULL = always shown, as before.
-- Additive column; custom_field_defs already has its tenant_isolation policy.
ALTER TABLE custom_field_defs ADD COLUMN IF NOT EXISTS show_when jsonb;
