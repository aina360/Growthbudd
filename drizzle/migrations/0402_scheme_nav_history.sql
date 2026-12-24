-- The client login's "1-day change" and 12-month value chart need a NAV older
-- than the latest one.
--   scheme_nav.prev_nav        the NAV before the latest, kept by the daily refresh
--   scheme_nav_monthly         each scheme's last NAV of a finished month, from
--                              AMFI's NAV history (src/lib/finance/nav-month-ends.ts)
-- Platform-shared market data like scheme_nav: no tenant_id, no RLS.
-- Additive and idempotent.

ALTER TABLE scheme_nav ADD COLUMN IF NOT EXISTS prev_nav numeric(14,4);
ALTER TABLE scheme_nav ADD COLUMN IF NOT EXISTS prev_nav_date date;

CREATE TABLE IF NOT EXISTS scheme_nav_monthly (
  scheme_code text NOT NULL,
  -- First day of the month the NAV closes.
  month       date NOT NULL,
  nav         numeric(14,4) NOT NULL,
  nav_date    date NOT NULL,
  PRIMARY KEY (scheme_code, month)
);

CREATE INDEX IF NOT EXISTS scheme_nav_monthly_month_idx ON scheme_nav_monthly (month);
