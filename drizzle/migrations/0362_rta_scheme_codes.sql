-- The full scheme name behind each registrar product code (lib/finance/scheme-codes.ts).
--
-- CAMS valuation statements name a holding by its product code alone
-- ("HGFGPG", "K1155", "L099G") with no scheme name, and the daily price job
-- could not match such a holding to an AMFI price: it kept the value of the
-- last statement. On 16 Dec 2026 that was Rs 350 Cr of Ahpal's AUM, Rs 219 Cr
-- of Akshar's, Rs 191 Cr of Investment Options' and Rs 136 Cr of Urmi's, not
-- moving with the market. A product code is the registrar's, the same for every
-- firm, and each of these codes appears with its full name in some firm's
-- transaction file — so the name is learnt once, platform-wide, here.
--
-- No tenant_id and no client data: a code and a scheme name. Rebuilt by the
-- price job (refreshSchemeCodeNames) from every firm's ledger and holdings.
-- Additive only.

CREATE TABLE IF NOT EXISTS rta_scheme_codes (
  code         text PRIMARY KEY,
  scheme_name  text NOT NULL,
  -- How many records carried this name for the code, and its share of all the
  -- names seen for it: a code is only used when one name clearly dominates.
  seen         integer NOT NULL DEFAULT 0,
  share        numeric(4,3) NOT NULL DEFAULT 1,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
