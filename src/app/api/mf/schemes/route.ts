import { handleApiError } from "@/lib/api/error-handler";
import { indiaToday, type NfoInfo } from "@/lib/mf/nfo-core";
/**
 * GET /api/mf/schemes?q=<text>&limit=<n>[&amc=<amc code>][&source=master|universe]
 *
 * The scheme search behind every scheme picker (SchemeAutocomplete).
 *
 *   source=master (the default) — the firm's own Scheme Master
 *     (scheme_master: active, not closed), the module every scheme field in
 *     the CRM picks from. `amc` narrows it to one AMC. NAV and category are
 *     joined from the AMFI feed (scheme_nav) and mfapi catalog (mf_schemes) by
 *     the shared AMFI scheme code, so calculators keep their NAV history.
 *     `masterEmpty: true` tells the picker the firm has not synced its master
 *     yet (Scheme Master → Sync from AMFI).
 *   nfo=1 (with source=master) — also the new fund offers open on AMFI today
 *     (nfo_schemes, lib/mf/nfo-feed.ts), after the master's rows. An NFO has
 *     no scheme code yet: it comes back with `nfo` set and code "nfo:<id>".
 *   sif=1 (with source=master) — only the SIF strategies (codes "SIF-120",
 *     lib/schemes/sif.ts): what a SIF task row searches.
 *   source=universe — the whole AMFI universe. Only the Scheme Master page uses
 *     it, to ADD a scheme to the master.
 */

import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { latestNavDateSql, latestNavSql } from "@/lib/finance/latest-nav";
import { requireSession } from "@/lib/auth/session";
import { deriveSchemeRisk, storedSchemeRisk } from "@/lib/mf/scheme-risk";
import { schemePlan } from "@/lib/mf/scheme-plan";
import { isDirectScheme, schemeRulesMasterSql, schemeRulesNameSql } from "@/lib/schemes/regular-growth";
import { schemeRules } from "@/lib/schemes/regular-growth-server";
import { fullSchemeName, inferPlanOption, planRank, type NavRow, type PlanOption } from "@/lib/schemes/full-name";

export const dynamic = "force-dynamic";

type NfoRow = NfoInfo & { name: string; amc: string | null; category: string | null };

type Row = {
  code: string; name: string; amc: string | null;
  category: string | null; nav: string | null; nav_date: string | null;
  plan?: string | null; risk_category?: string | null;
  verdict?: string | null; shortlisted?: boolean | null;
  known?: PlanOption;
};

/** Each row under its full name — plan and option included — Regular Growth first. */
async function withFullNames(tx: any, rows: Row[]): Promise<Row[]> {
  if (!rows.length) return rows;
  const names = [...new Set(rows.map((r) => r.name))];
  const sib = (await tx.execute(sql`
    SELECT n.scheme_code AS code, n.scheme_name AS name, n.isin, n.isin_reinvest AS "isinReinvest",
           n.nav::float8 AS nav, n.nav_date::text AS "navDate", m.scheme_name AS "altName"
      FROM scheme_nav n LEFT JOIN mf_schemes m ON m.scheme_code = n.scheme_code
     WHERE n.scheme_name IN (${sql.join(names.map((n) => sql`${n}`), sql`, `)})
  `)).rows as NavRow[];
  const byName = new Map<string, NavRow[]>();
  for (const s of sib) byName.set(s.name, [...(byName.get(s.name) ?? []), s]);
  const known = new Map<string, { row: NavRow; po: PlanOption }>();
  for (const group of byName.values()) for (const [code, po] of inferPlanOption(group)) known.set(code, { row: group.find((g) => g.code === code)!, po });
  return rows
    .map((r, i) => { const k = known.get(r.code); return { r: k ? { ...r, name: fullSchemeName(k.row, k.po), known: k.po } : r, rank: k ? planRank(k.po) : 1, i }; })
    // Same scheme together in the order it was found; within it, Regular Growth first.
    .sort((a, b) => names.indexOf(rows[a.i].name) - names.indexOf(rows[b.i].name) || a.rank - b.rank || a.i - b.i)
    .map((x) => x.r);
}

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(req.url);
    const q = (searchParams.get("q") ?? "").trim().replace(/[%_]/g, " ");
    const limit = Math.min(50, Math.max(1, Number(searchParams.get("limit")) || 20));
    const source = searchParams.get("source") === "universe" ? "universe" : "master";
    const amc = (searchParams.get("amc") ?? "").trim();
    const sifOnly = searchParams.get("sif") === "1";
    // plan=regular: only Regular plans (a proposal recommends the plan the
    // distributor is paid on). Direct is the Scheme Master's Plan, else a
    // "Direct" in the AMFI scheme name; a scheme neither marks stays.
    const regularOnly = searchParams.get("plan") === "regular";
    const withNfo = searchParams.get("nfo") === "1" && source === "master";
    const DIRECT_IN_NAME = String.raw`\mdirect\M`; // Postgres word boundaries
    if (q.length < 2 && !(source === "master" && amc)) return NextResponse.json({ schemes: [] });
    // Every word must appear, in any order: "hdfc flexi" finds "HDFC Flexi Cap Fund".
    const words = q.split(/\s+/).filter(Boolean).slice(0, 6);
    // A firm that keeps only Regular Plan, Growth option schemes, in both sources.
    const rules = await schemeRules(session);
    const nameRule = schemeRulesNameSql(rules, sql`sn.scheme_name`, sql`COALESCE(m.scheme_category, sn.scheme_category)`);
    // Names AMFI leaves without a plan or option are completed (lib/schemes/full-name),
    // and one name's rows are re-ordered Regular Growth first — so read past the limit.
    const fetchLimit = 80;
    // A completed name can turn out to be a Direct plan: a Regular-only search, or a
    // firm that hides Direct plans, drops it too.
    const noDirect = regularOnly || rules.hideDirect;
    const shown = (r: Row) => !noDirect || !isDirectScheme({ schemeName: r.name, plan: r.known?.plan ?? r.plan });

    const out = await withTenant(session.tenantId, async (tx) => {
      if (source === "universe") {
        // scheme_nav (AMFI feed) is the always-populated universe of schemes;
        // mf_schemes (mfapi catalog) enriches it with scheme_category.
        const match = sql.join(words.map((w) => sql`(sn.scheme_name ILIKE ${`%${w}%`} OR sn.amc_name ILIKE ${`%${w}%`})`), sql` AND `);
        const r = await tx.execute(sql`
          SELECT sn.scheme_code AS code, sn.scheme_name AS name,
                 COALESCE(m.fund_house, sn.amc_name) AS amc, m.scheme_category AS category,
                 ${latestNavSql}::numeric AS nav, ${latestNavDateSql} AS nav_date
            FROM scheme_nav sn
            LEFT JOIN mf_schemes m ON m.scheme_code = sn.scheme_code
           WHERE ${match}${regularOnly ? sql` AND sn.scheme_name !~* ${DIRECT_IN_NAME}` : sql``}
                 ${nameRule ? sql` AND ${nameRule}` : sql``}
           ORDER BY length(sn.scheme_name) ASC, sn.scheme_name ASC
           LIMIT ${fetchLimit}
        `);
        return { rows: (await withFullNames(tx, r.rows as Row[])).filter(shown).slice(0, limit), masterEmpty: false };
      }

      const conds = [sql`s.tenant_id = ${session.tenantId}::uuid`, sql`s.is_active`, sql`COALESCE(s.is_closed, false) = false`];
      if (amc) conds.push(sql`s.amc_code = ${amc}`);
      if (sifOnly) conds.push(sql`s.scheme_code LIKE 'SIF-%'`);
      if (regularOnly) {
        conds.push(sql`COALESCE(s.plan, '') <> 'direct'`);
        conds.push(sql`(s.plan = 'regular' OR s.scheme_name !~* ${DIRECT_IN_NAME})`);
      }
      { const r = schemeRulesMasterSql(rules, "s"); if (r) conds.push(r); }
      for (const w of words) conds.push(sql`(s.scheme_name ILIKE ${`%${w}%`} OR s.amc_code ILIKE ${`%${w}%`} OR s.scheme_code = ${w})`);
      const r = await tx.execute(sql`
        SELECT s.scheme_code AS code, s.scheme_name AS name,
               COALESCE(a.name, s.amc_code) AS amc,
               COALESCE(s.category, m.scheme_category) AS category,
               ${latestNavSql}::numeric AS nav, ${latestNavDateSql} AS nav_date,
               s.plan, s.risk_category,
               s.evaluation->>'verdict' AS verdict, s.is_shortlisted AS shortlisted
          FROM scheme_master s
          LEFT JOIN amc_master a ON a.tenant_id = s.tenant_id AND a.code = s.amc_code
          LEFT JOIN scheme_nav sn ON sn.scheme_code = s.scheme_code
          LEFT JOIN mf_schemes m ON m.scheme_code = s.scheme_code
         WHERE ${sql.join(conds, sql` AND `)}
         ORDER BY COALESCE(s.is_shortlisted, false) DESC, length(s.scheme_name) ASC, s.scheme_name ASC
         LIMIT ${fetchLimit}
      `);
      let masterEmpty = false;
      if (r.rows.length === 0) {
        const n = await tx.execute(sql`SELECT 1 FROM scheme_master WHERE tenant_id = ${session.tenantId}::uuid AND is_active LIMIT 1`);
        masterEmpty = n.rows.length === 0;
      }
      const rows = r.rows as Row[];
      // Open NFOs matching every word (an AMC filter matches its name loosely).
      let nfos: NfoRow[] = [];
      if (withNfo && (words.length || amc)) {
        const nconds = [sql`(closes_on IS NULL OR closes_on >= ${indiaToday()}::date)`];
        for (const w of words) nconds.push(sql`(scheme_name ILIKE ${`%${w}%`} OR amc_name ILIKE ${`%${w}%`})`);
        if (amc) nconds.push(sql`amc_name ILIKE ${`%${amc.split(/\s+/)[0]}%`}`);
        nfos = (await tx.execute(sql`
          SELECT amfi_id AS "amfiId", scheme_name AS name, amc_name AS amc, scheme_category AS category,
                 opens_on::text AS "opensOn", closes_on::text AS "closesOn", offer_price AS "offerPrice",
                 min_amount AS "minAmount", scheme_type AS "schemeType", sid_url AS "sidUrl"
            FROM nfo_schemes WHERE ${sql.join(nconds, sql` AND `)}
           ORDER BY closes_on ASC NULLS LAST, scheme_name ASC LIMIT 8
        `)).rows as NfoRow[];
      }
      return { rows: (await withFullNames(tx, rows)).filter(shown).slice(0, limit), masterEmpty: masterEmpty && !nfos.length, nfos };
    });

    return NextResponse.json({
      masterEmpty: out.masterEmpty,
      schemes: out.rows.map((r) => ({
        schemeCode: r.code,
        schemeName: r.name,
        amc: r.amc,
        category: r.category,
        nav: r.nav != null ? Number(r.nav) : null,
        navDate: r.nav_date,
        // The riskometer the firm set on its Scheme Master, else the SEBI band
        // derived from the scheme category (mfapi has no official riskometer
        // field). null when neither is known.
        risk: storedSchemeRisk(r.risk_category) ?? deriveSchemeRisk(r.category, r.name),
        // Regular / Direct: the master's Plan, else read from the scheme name.
        plan: r.known ? r.known.plan : schemePlan(r.plan, r.name),
        // The firm's own review (Scheme Master → Evaluate) — master rows only.
        verdict: r.verdict === "pass" || r.verdict === "watch" || r.verdict === "reject" ? r.verdict : null,
        shortlisted: r.shortlisted === true,
      })).concat(
        (("nfos" in out ? out.nfos : undefined) ?? []).map((n: NfoRow) => ({
          schemeCode: `nfo:${n.amfiId}`,
          schemeName: n.name,
          amc: n.amc,
          category: n.category,
          nav: null,
          navDate: null,
          risk: deriveSchemeRisk(n.category, n.name),
          plan: null,
          verdict: null,
          shortlisted: false,
          nfo: {
            amfiId: n.amfiId, opensOn: n.opensOn, closesOn: n.closesOn, offerPrice: n.offerPrice,
            minAmount: n.minAmount, schemeType: n.schemeType, sidUrl: n.sidUrl,
          },
        })) as never[]
      ),
    });
  } catch (err: any) {
    return handleApiError(err);
  }
}
