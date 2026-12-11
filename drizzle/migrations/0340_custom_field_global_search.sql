-- A custom field ticked "Allow Global Search" has its value matched by the Ctrl+K
-- search, so typing the value finds the client / lead that holds it.
-- Additive column; custom_field_defs already has its tenant_isolation policy.
ALTER TABLE custom_field_defs ADD COLUMN IF NOT EXISTS allow_global_search boolean NOT NULL DEFAULT false;
