-- Couriers (2026-12-28, Akshar Invest): the sender or recipient can be a client,
-- picked by search. The client is linked here; the name, mobile and email on the
-- courier stay as they were written, so a courier reads the same after the client
-- changes. NULL = "Other", typed by hand. Nullable, so no existing row changes.
ALTER TABLE courier_entries ADD COLUMN IF NOT EXISTS sender_investor_id uuid REFERENCES investors(id) ON DELETE SET NULL;
ALTER TABLE courier_entries ADD COLUMN IF NOT EXISTS recipient_investor_id uuid REFERENCES investors(id) ON DELETE SET NULL;
