-- Ahpal Financial Services (ARN-320014), 2027-01-02: "Who is the meeting with?" also offers
-- Family, with the family member who attended; the meeting shows on every member's profile
-- (firm flag meetingWithFamily). with_family marks such a meeting: family_id is the family
-- and investor_id the member who attended. Other meetings that carry a family_id (a family
-- page's review) stay false and behave as before.

ALTER TABLE review_meetings ADD COLUMN IF NOT EXISTS with_family boolean NOT NULL DEFAULT false;

-- subscriptions and tenants force row-level security; this finds the firm by ARN across
-- tenants, so it runs with the platform flag the tenant_isolation policy honours. Local to
-- this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"meetingWithFamily": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '320014')
   AND NOT (COALESCE(s.feature_flags_override, '{}'::jsonb) @> '{"meetingWithFamily": true}'::jsonb);
