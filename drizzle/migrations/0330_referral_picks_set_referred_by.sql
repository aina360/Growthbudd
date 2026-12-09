-- A client picked under another client's Referrals is referred BY that client. Until now the pick
-- only saved a card on the referrer, so the picked client's "Referred By" stayed empty. New picks
-- are linked by the API (syncReferralLinks); this fills the ones already saved. Only a blank
-- "Referred By" is filled, and a client is never their own referrer.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE investors t
   SET referred_by_investor_id = r.id,
       referral_client_name = r.name,
       updated_at = now()
  FROM investors r,
       LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.referrals) = 'array' THEN r.referrals ELSE '[]'::jsonb END) AS e(item)
 WHERE r.tenant_id = t.tenant_id
   AND r.deleted_at IS NULL AND r.merged_into_id IS NULL
   AND e.item ->> 'kind' = 'client'
   AND (e.item ->> 'refId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   AND (e.item ->> 'refId')::uuid = t.id
   AND t.id <> r.id
   AND t.referred_by_investor_id IS NULL
   AND t.deleted_at IS NULL AND t.merged_into_id IS NULL;
