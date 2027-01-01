-- The insurance line a team member works on: 'personal' or 'commercial'; NULL
-- is both (lib/insurance/staff-line.ts). Read only for a firm with the
-- insuranceTeamLines switch on.
ALTER TABLE users ADD COLUMN IF NOT EXISTS insurance_line text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_insurance_line_check') THEN
    ALTER TABLE users ADD CONSTRAINT users_insurance_line_check CHECK (insurance_line IN ('personal', 'commercial'));
  END IF;
END $$;
