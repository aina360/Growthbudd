/**
 * The server's last word on a proposal's lines, run inside the save's
 * transaction (create, edit, PDF preview) — after the past returns
 * (lib/mf/scheme-performance, fetched before the transaction):
 *
 *  1. stamps each MF line with what the firm recorded on its Scheme Master
 *     (Evaluate): its verdict, expense ratio and benchmark;
 *  2. estimates the tax a switch / redemption would realise, FIFO over the
 *     client's own purchase lots at the NAV their valuation uses;
 *  3. checks the firm's proposal rules (Settings → Proposals): the cap on an
 *     assumed return, a reason for a scheme the firm rated Reject, and a
 *     switch / redemption that says what it acts on.
 *
 * Whatever the browser sent for a stamped field was already dropped
 * (SERVER_FIELDS in lib/mf/scheme-performance-core). SERVER-ONLY.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { FirmVerdict, ProposalLineItem, SchemeFacts, TaxEstimate } from "@/db/schema/proposals";
import { loadProposalSettings } from "./settings";
import { returnCapErrors, type ProposalSettings } from "./settings-core";
import { recommendationType } from "./items";
import { loadFirmTxGroups } from "@/lib/tax/firm-gains";
import { fifoOpenLots, currentFyStartYear } from "@/lib/tax/realized-gains";
import { isEquityTaxed } from "@/lib/tax/harvesting";
import { valueInvestorCached } from "@/lib/finance/valuation";
import { nfoClosed, nfoDay, type NfoInfo } from "@/lib/mf/nfo-core";

type Line = Record<string, any>;
const DAY = 86_400_000;
const r2 = (n: number) => Math.round(n * 100) / 100;

export async function prepareProducts(
  tx: Tx,
  tenantId: string,
  products: unknown[],
  opts: { investorId?: string | null; validate?: boolean } = {}
): Promise<{ products: Line[]; errors: string[]; settings: ProposalSettings }> {
  let lines = (products ?? []) as Line[];
  const settings = await loadProposalSettings(tx, tenantId);
  lines = await stampSchemeFacts(tx, tenantId, lines);
  lines = await stampNfos(tx, lines);
  if (opts.investorId) {
    try {
      lines = await stampTaxEstimates(tx, tenantId, opts.investorId, lines);
    } catch (e) {
      // An estimate is a courtesy — never a reason a proposal cannot be saved.
      console.warn("[proposals] tax estimate failed:", (e as Error)?.message);
    }
  }
  const errors = opts.validate === false ? [] : proposalRuleErrors(settings, lines);
  return { products: lines, errors, settings };
}

/** The firm's rules a line breaks, as sentences the RM can act on. */
export function proposalRuleErrors(settings: ProposalSettings, lines: Line[]): string[] {
  const out = returnCapErrors(settings, lines);
  lines.forEach((it, i) => {
    if (it?.kind !== "mf") return;
    const rt = recommendationType(it as ProposalLineItem);
    const n = `Line ${i + 1}`;
    if (settings.rejectNeedsReason && !String(it.verdictReason ?? "").trim()) {
      if (it.firmVerdict === "reject" && rt !== "redeem" && rt !== "switch") {
        out.push(`${n}: the firm's review rated ${it.schemeName || "this scheme"} Reject. Give a reason to recommend it, or pick another scheme.`);
      }
      if (it.toFirmVerdict === "reject" && (rt === "stp" || rt === "switch")) {
        out.push(`${n}: the firm's review rated ${it.toSchemeName || "the target scheme"} Reject. Give a reason to recommend it, or pick another scheme.`);
      }
    }
    if (it.nfo && nfoClosed(it.nfo)) {
      out.push(`${n}: the new fund offer ${it.schemeName || "on this line"} closed on ${nfoDay(it.nfo.closesOn)}. Pick another scheme.`);
    }
    if (rt === "switch" || rt === "redeem") {
      if (!it.schemeCode) out.push(`${n}: pick the holding to ${rt === "switch" ? "switch out of" : "redeem"} from the client's schemes.`);
      if (!it.allUnits && !(Number(it.amount) > 0)) out.push(`${n}: enter the amount, or tick "All units".`);
      if (rt === "switch" && !String(it.toSchemeName ?? "").trim()) out.push(`${n}: pick the scheme to switch into.`);
    }
  });
  return out;
}

/** An NFO line's offer details, from the imported AMFI list (never the browser's). */
async function stampNfos(tx: Tx, lines: Line[]): Promise<Line[]> {
  const ids = [...new Set(lines.filter((it) => it?.kind === "mf" && it.nfo?.amfiId).map((it) => String(it.nfo.amfiId)))];
  if (!ids.length) return lines.map((it) => (it?.nfo && !it.nfo.amfiId ? { ...it, nfo: null } : it));
  const rows = (await tx.execute(sql`
    SELECT amfi_id AS "amfiId", opens_on::text AS "opensOn", closes_on::text AS "closesOn", offer_price AS "offerPrice",
           min_amount AS "minAmount", scheme_type AS "schemeType", sid_url AS "sidUrl"
      FROM nfo_schemes WHERE amfi_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))
  `)).rows as NfoInfo[];
  const byId = new Map(rows.map((r) => [r.amfiId, r]));
  return lines.map((it) => {
    if (it?.kind !== "mf" || !it.nfo) return it;
    const r = byId.get(String(it.nfo.amfiId));
    return r ? { ...it, nfo: r, schemeCode: undefined } : { ...it, nfo: null };
  });
}

async function stampSchemeFacts(tx: Tx, tenantId: string, lines: Line[]): Promise<Line[]> {
  const codes = new Set<string>();
  for (const it of lines) {
    if (it?.kind !== "mf") continue;
    if (it.schemeCode) codes.add(String(it.schemeCode));
    if (it.toSchemeCode) codes.add(String(it.toSchemeCode));
  }
  if (!codes.size) return lines;
  const rows = (await tx.execute(sql`
    SELECT scheme_code AS code, evaluation->>'verdict' AS verdict,
           NULLIF(evaluation->>'expenseRatioPct', '')::float8 AS ter,
           evaluation->>'evaluatedAt' AS "evaluatedAt", benchmark
      FROM scheme_master
     WHERE tenant_id = ${tenantId}::uuid
       AND scheme_code IN (${sql.join([...codes].map((c) => sql`${c}`), sql`, `)})
  `)).rows as Array<{ code: string; verdict: string | null; ter: number | null; evaluatedAt: string | null; benchmark: string | null }>;
  const by = new Map(rows.map((r) => [String(r.code), r]));
  const verdict = (v: string | null | undefined): FirmVerdict | undefined =>
    v === "pass" || v === "watch" || v === "reject" ? v : undefined;
  return lines.map((it) => {
    if (it?.kind !== "mf") return it;
    const next: Line = { ...it };
    const m = it.schemeCode ? by.get(String(it.schemeCode)) : undefined;
    const t = it.toSchemeCode ? by.get(String(it.toSchemeCode)) : undefined;
    const v = verdict(m?.verdict), tv = verdict(t?.verdict);
    if (v) next.firmVerdict = v;
    if (tv) next.toFirmVerdict = tv;
    if (m && (m.ter != null || m.benchmark)) {
      const facts: SchemeFacts = {
        expenseRatioPct: m.ter != null && Number.isFinite(Number(m.ter)) ? Number(m.ter) : null,
        benchmark: m.benchmark || null,
        asOf: m.evaluatedAt ? String(m.evaluatedAt).slice(0, 10) : null,
      };
      next.schemeFacts = facts;
    }
    return next;
  });
}

async function stampTaxEstimates(tx: Tx, tenantId: string, investorId: string, lines: Line[]): Promise<Line[]> {
  const wanted = lines.some((it) => {
    const rt = it?.kind === "mf" ? recommendationType(it as ProposalLineItem) : null;
    return (rt === "switch" || rt === "redeem") && it.schemeCode;
  });
  if (!wanted) return lines;

  const valuation = await valueInvestorCached(tx, investorId);
  const group = (await loadFirmTxGroups(tx, { tenantId, investorId })).get(investorId);
  const open = group ? fifoOpenLots(group.rows, currentFyStartYear()).open : [];
  const today = new Date();
  const asOf = today.toISOString().slice(0, 10);

  return lines.map((it) => {
    const rt = it?.kind === "mf" ? recommendationType(it as ProposalLineItem) : null;
    if ((rt !== "switch" && rt !== "redeem") || !it.schemeCode) return it;
    const code = String(it.schemeCode);
    const sameFolio = (f: string | null | undefined) => !it.folioNumber || !f || String(f) === String(it.folioNumber);
    const holding = (valuation.holdings ?? []).find(
      (h) => String(h.schemeCode ?? "") === code && (sameFolio(h.folioNumber) || (h.folioNumbers ?? []).includes(String(it.folioNumber)))
    );
    const nav = holding?.latestNav ?? null;
    if (!holding || !nav || !(nav > 0)) return it;

    const value = holding.currentValue ?? holding.netUnits * nav;
    const amount = it.allUnits ? value : Math.min(Number(it.amount) || 0, value);
    if (!(amount > 0)) return it;

    const lots = open
      .filter((l) => String(l.schemeCode ?? "") === code && sameFolio(l.folioNumber))
      .sort((a, b) => a.date.localeCompare(b.date));
    let units = amount / nav, gain = 0, lt = 0, st = 0, stAmount = 0;
    for (const l of lots) {
      if (units <= 1e-9) break;
      const u = Math.min(l.units, units);
      const g = (nav - l.nav) * u;
      const longTerm = (today.getTime() - Date.parse(l.date)) / DAY > 365;
      if (longTerm) lt += g; else { st += g; stAmount += u * nav; }
      gain += g;
      units -= u;
    }
    const est: TaxEstimate = {
      asOf,
      amount: r2(amount),
      gain: r2(gain),
      ltGain: r2(lt),
      stGain: r2(st),
      equity: isEquityTaxed(it.category, it.schemeName),
      shortTermPct: Math.round((stAmount / amount) * 100),
      // Units the purchase history does not cover have no known cost.
      incomplete: units > 1e-6,
    };
    return { ...it, taxEstimate: est };
  });
}
