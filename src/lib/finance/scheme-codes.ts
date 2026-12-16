/**
 * The full scheme name behind a registrar product code (migration 0362).
 *
 * A CAMS valuation statement names a holding by its product code alone —
 * "HGFGPG", "K1155", "L099G" — and stores no scheme name, so the daily price
 * job could not match it to an AMFI price and the holding kept the value of the
 * last statement. Found 16 Dec 2026: Rs 897 Cr across Ahpal, Akshar, Investment
 * Options and Urmi, not moving with the market.
 *
 * Product codes are the registrar's, identical for every firm, and every one of
 * those codes appears with its full name in SOME firm's transaction file
 * ("HGFGPG" = HDFC Large & Mid Cap Fund - Regular Plan - Growth). So the name is
 * learnt platform-wide: a code and a scheme name, never client data.
 *
 * A code is used only when one name clearly dominates (SHARE_MIN of every name
 * seen for it, spellings like "&" / "and" counted as one), so a code two
 * registrars happen to share never names the wrong scheme.
 */
import { sql } from "drizzle-orm";
import { withSystem, type Tx } from "@/db/client";

export const SHARE_MIN = 0.6;
const REBUILD_AFTER_HOURS = 20;
const CACHE_TTL_MS = 30 * 60_000;

/** The key a code is stored under. */
export const codeKey = (code: string | null | undefined) => String(code ?? "").trim().toUpperCase();

/** A name that is really just the code (or nothing) — no use for pricing. */
export function isCodeLikeName(name: string | null | undefined, code: string | null | undefined): boolean {
  const n = String(name ?? "").trim();
  if (n.length < 7) return true;
  return n.toUpperCase().replace(/\s+/g, "") === codeKey(code);
}

/**
 * Rebuild the table from every firm's transactions and holdings. System
 * context (it reads across firms); only code + name pairs leave the query.
 */
/**
 * The winning name per code, across every firm's transactions and holdings:
 * spellings that differ only in case, "&"/"and" or punctuation count as one,
 * and the most common spelling of the most common name wins. Read-only.
 */
function winningNamesSql() {
  return sql`
    WITH pairs AS (
      SELECT upper(btrim(scheme_code)) AS code, btrim(scheme_name) AS name, count(*)::int AS n
        FROM transactions
       WHERE scheme_code IS NOT NULL AND length(btrim(scheme_code)) BETWEEN 2 AND 20
         AND length(btrim(COALESCE(scheme_name, ''))) >= 7
       GROUP BY 1, 2
      UNION ALL
      SELECT upper(btrim(s->>'schemeCode')), btrim(s->>'schemeName'), count(*)::int
        FROM folios f CROSS JOIN LATERAL jsonb_array_elements(COALESCE(f.schemes, '[]'::jsonb)) s
       WHERE length(btrim(COALESCE(s->>'schemeCode', ''))) BETWEEN 2 AND 20
         AND length(btrim(COALESCE(s->>'schemeName', ''))) >= 7
       GROUP BY 1, 2
    ),
    named AS (
      SELECT code, name, n,
             regexp_replace(replace(lower(name), '&', 'and'), '[^a-z0-9]', '', 'g') AS k
        FROM pairs
       WHERE upper(regexp_replace(name, '[[:space:]]', '', 'g')) <> code
    ),
    by_key AS (
      SELECT code, k, sum(n)::int AS n,
             (array_agg(name ORDER BY n DESC, length(name) DESC))[1] AS name
        FROM named GROUP BY code, k
    ),
    ranked AS (
      SELECT code, name, n, sum(n) OVER (PARTITION BY code) AS total,
             row_number() OVER (PARTITION BY code ORDER BY n DESC, name) AS rk
        FROM by_key
    )
    SELECT code, name AS scheme_name, n AS seen, round(n::numeric / total, 3) AS share
      FROM ranked WHERE rk = 1`;
}

/** The same rows, without writing anything — for checks and dry runs. */
export async function computeSchemeCodeNames(tx: Tx): Promise<Array<{ code: string; scheme_name: string; seen: number; share: string }>> {
  return (await tx.execute(winningNamesSql())).rows as Array<{ code: string; scheme_name: string; seen: number; share: string }>;
}

/**
 * Rebuild the table from every firm's transactions and holdings. System
 * context (it reads across firms); only code + name pairs leave the query.
 */
export async function rebuildSchemeCodeNames(): Promise<{ codes: number }> {
  return withSystem(async (tx) => {
    await tx.execute(sql`SET LOCAL statement_timeout = '300s'`);
    const r = await tx.execute(sql`
      INSERT INTO rta_scheme_codes (code, scheme_name, seen, share, updated_at)
      SELECT code, scheme_name, seen, share, now() FROM (${winningNamesSql()}) w
      ON CONFLICT (code) DO UPDATE
         SET scheme_name = EXCLUDED.scheme_name, seen = EXCLUDED.seen,
             share = EXCLUDED.share, updated_at = now()
      RETURNING code
    `);
    cache = null;
    return { codes: r.rows.length };
  });
}

/** Rebuild when the table is empty or older than a day's runs. Never throws. */
export async function refreshSchemeCodeNamesIfStale(): Promise<void> {
  try {
    const stale = await withSystem(async (tx) => {
      const r = (await tx.execute(sql`SELECT max(updated_at) AS at FROM rta_scheme_codes`)).rows[0] as { at: string | null } | undefined;
      return !r?.at || Date.now() - new Date(r.at).getTime() > REBUILD_AFTER_HOURS * 3600_000;
    });
    if (!stale) return;
    const { codes } = await rebuildSchemeCodeNames();
    console.log(`[scheme-codes] rebuilt: ${codes} registrar code(s) named`);
  } catch (err) {
    console.error("[scheme-codes] rebuild failed:", (err as Error)?.message);
  }
}

let cache: { at: number; names: Map<string, string> } | null = null;

/** code → full scheme name, for codes whose name clearly dominates. Cached per process. */
export async function loadSchemeCodeNames(tx: Tx): Promise<Map<string, string>> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.names;
  const names = new Map<string, string>();
  try {
    const rows = (await tx.execute(sql`
      SELECT code, scheme_name FROM rta_scheme_codes WHERE share >= ${SHARE_MIN}
    `)).rows as Array<{ code: string; scheme_name: string }>;
    for (const r of rows) names.set(r.code, r.scheme_name);
  } catch {
    // Table not there yet (a database behind the migrations): price as before.
  }
  cache = { at: Date.now(), names };
  return names;
}

/**
 * The name to price a holding by: its own, unless it has none (or only its
 * code), then the name its registrar code carries.
 */
export function nameForHolding(
  names: Map<string, string>,
  code: string | null | undefined,
  name: string | null | undefined,
): { name: string; borrowed: boolean } {
  if (!isCodeLikeName(name, code)) return { name: String(name).trim(), borrowed: false };
  const known = names.get(codeKey(code));
  return known ? { name: known, borrowed: true } : { name: String(name ?? ""), borrowed: false };
}
