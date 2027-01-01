-- A lead who asked not to be contacted: no message leaves the CRM for them
-- (lib/leads/do-not-contact.ts). Set on the lead, or by a column in the lead
-- import, for a firm with insurance leads.
ALTER TABLE leads ADD COLUMN IF NOT EXISTS do_not_contact boolean NOT NULL DEFAULT false;
