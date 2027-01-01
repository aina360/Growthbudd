-- The insurance line a team member works on: 'personal' or 'commercial'; NULL
-- is both (lib/insurance/staff-line.ts). Read only for a firm with the
-- insuranceTeamLines switch on.
ALTER TABLE users ADD COLUMN IF NOT EXISTS insurance_line text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_insurance_line_check') THEN
    ALTER TABLE users ADD CONSTRAINT users_insurance_line_check CHECK (insurance_line IN ('personal', 'commercial'));
  END IF;
END $$;

-- On for We Care only. Everyone starts on both lines, so nothing changes until
-- a line is chosen on a team member's page.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"insuranceTeamLines": true}'::jsonb
 WHERE s.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND COALESCE(s.feature_flags_override ->> 'insuranceTeamLines', 'false') <> 'true';
