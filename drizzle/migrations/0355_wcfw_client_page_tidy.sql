-- 0355 — We Care: a tidier client page (2026-12-16).
--
-- clientPageTidy — client setup on top while it is incomplete, a "last
-- contact · next" line under the name, RM and category changed from the
-- summary row, the call / mail / WhatsApp buttons kept in view, no repeated
-- lists or explanation text, cross-sell as one-click chips, and an email or
-- WhatsApp sent by hand from the CRM counting as contact.
-- Switched on for We Care Freedom Wealth only; nothing else changes.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
         || '{"clientPageTidy": true}'::jsonb
 WHERE s.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND COALESCE(s.feature_flags_override ->> 'clientPageTidy', 'false') <> 'true';
