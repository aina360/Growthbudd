-- Business Entries (2026-12-21): a Redemption line can be booked as units, or as
-- "All units" (redeem everything held), the same as a redemption row of a Task.
-- `business_entry_lines.units` already existed; this adds the all-units flag.
-- NOT NULL DEFAULT false, so every existing row reads "not all units" and nothing
-- changes. Idempotent. The table already has its tenant_isolation policy.

ALTER TABLE business_entry_lines ADD COLUMN IF NOT EXISTS all_units boolean NOT NULL DEFAULT false;
