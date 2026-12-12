-- The SIP start date on a Business Entry's SIP line (2026-12-12). Asked only of
-- firms with the sipStartDate switch (0344: We Care Freedom Wealth); blank
-- everywhere else. It is the start date the SIP book is given when the entry is
-- counted; without it the SIP book keeps using the business date.
--
-- A nullable column with no default: no existing row changes.
ALTER TABLE business_entry_lines ADD COLUMN IF NOT EXISTS sip_start_date date;
