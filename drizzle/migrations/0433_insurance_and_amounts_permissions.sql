-- Separate permissions for insurance work and for clients' investment amounts (2026-12-30).
--   insurance.claims.view / .write   claims, split from the policy permission
--   insurance.papers.view            a claim's bills, reports and other files
--   insurance.commission.view        the insurance commission ledger and a policy's commission
--   insurance.quotes.view / .write   RFQs, quotations and proposals
--   investor.amounts.view            AUM, SIPs, folios, holdings, statements
-- Every role that could see these before still does (lib/auth/rbac.ts). A custom permission list
-- is an allow-list, so a person with one would lose what they have today: give each list the new
-- permissions its old ones covered. The owner unticks what a person should not have.
-- The web session carries the list it was signed with, so those people sign in again once.
-- users carries FORCED row-level security: run with the platform flag, local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

WITH wanted AS (
  SELECT u.id,
         (SELECT COALESCE(jsonb_agg(DISTINCT m.cap), '[]'::jsonb)
            FROM (VALUES
                   ('insurance.view',  'insurance.claims.view'),
                   ('insurance.view',  'insurance.papers.view'),
                   ('insurance.view',  'insurance.commission.view'),
                   ('insurance.view',  'insurance.quotes.view'),
                   ('insurance.write', 'insurance.claims.write'),
                   ('insurance.write', 'insurance.quotes.write'),
                   (NULL,              'investor.amounts.view')
                 ) AS m(had, cap)
           WHERE (m.had IS NULL OR u.permissions ? m.had)
             AND NOT u.permissions ? m.cap) AS add
    FROM users u
   WHERE u.permissions IS NOT NULL
     AND jsonb_typeof(u.permissions) = 'array'
     AND jsonb_array_length(u.permissions) > 0
     -- Runs once: a list that already names any of these was set after the split.
     AND NOT u.permissions ?| array['investor.amounts.view', 'insurance.claims.view', 'insurance.papers.view', 'insurance.commission.view']
)
UPDATE users u
   SET permissions = u.permissions || w.add,
       sessions_invalid_after = now()
  FROM wanted w
 WHERE u.id = w.id
   AND jsonb_array_length(w.add) > 0;
