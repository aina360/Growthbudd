-- New fund offers open on AMFI (portal.amfiindia.com/nfo.aspx), imported daily
-- so a proposal can recommend an NFO before it has a NAV or a scheme code.
-- Platform-shared reference data like scheme_nav: no tenant_id, no RLS.
-- Additive and idempotent.

CREATE TABLE IF NOT EXISTS nfo_schemes (
  amfi_id          text PRIMARY KEY,
  amc_name         text,
  scheme_name      text NOT NULL,
  objective        text,
  scheme_type      text,
  scheme_category  text,
  opens_on         date,
  closes_on        date,
  offer_price      text,
  min_amount       text,
  website          text,
  sid_url          text,
  last_seen_at     timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS nfo_schemes_closes_idx ON nfo_schemes (closes_on);
