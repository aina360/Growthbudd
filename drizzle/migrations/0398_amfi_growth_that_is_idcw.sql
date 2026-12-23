-- AMFI's file calls some IDCW options "Growth" (HSBC Multi Cap, Regular Plan,
-- came twice). The parser now renames them; this corrects the names already
-- saved. Same rule: a "Growth" row with a reinvestment ISIN whose namesake has
-- none. The Scheme Master is renamed here too, because a firm that keeps only
-- Regular Growth schemes would never get the new name from "Sync from AMFI".
SELECT set_config('app.is_platform_admin', 'true', true);

WITH bad AS (
  SELECT a.scheme_code
    FROM scheme_nav a
   WHERE a.scheme_name ~* ' - growth( option)?$'
     AND a.isin_reinvest ~* '^INF'
     AND EXISTS (
       SELECT 1 FROM scheme_nav b
        WHERE b.scheme_code <> a.scheme_code
          AND lower(b.scheme_name) = lower(a.scheme_name)
          AND COALESCE(b.isin_reinvest, '') !~* '^INF'
     )
),
nav AS (
  UPDATE scheme_nav n
     SET scheme_name = regexp_replace(n.scheme_name, ' - growth( option)?$', ' - IDCW', 'i')
    FROM bad
   WHERE n.scheme_code = bad.scheme_code
)
UPDATE scheme_master s
   SET scheme_name = regexp_replace(s.scheme_name, ' - growth( option)?$', ' - IDCW', 'i'),
       "option" = 'idcw_payout',
       updated_at = now()
  FROM bad
 WHERE s.scheme_code = bad.scheme_code
   AND s.scheme_name ~* ' - growth( option)?$';
