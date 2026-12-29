-- A "SIP Pause" line on a Business Entry records the months paused, the date the
-- pause begins and the date the SIP starts again (pause date + months).

ALTER TABLE business_entry_lines ADD COLUMN IF NOT EXISTS sip_pause_months smallint;
ALTER TABLE business_entry_lines ADD COLUMN IF NOT EXISTS sip_pause_date date;
ALTER TABLE business_entry_lines ADD COLUMN IF NOT EXISTS sip_resume_date date;
