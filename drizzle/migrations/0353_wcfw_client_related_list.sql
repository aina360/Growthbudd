-- 0353 — We Care: the Related List on the client page (2026-12-16).
--
-- clientRelatedList — a column beside the client page's tabs with every kind of
-- record about the client and its count; a click jumps to the section.
-- Switched on for We Care Freedom Wealth only.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
         || '{"clientRelatedList": true}'::jsonb
 WHERE s.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND COALESCE(s.feature_flags_override ->> 'clientRelatedList', 'false') <> 'true';
