/**
 * The server's last word on a proposal's lines, run inside the save's
 * transaction (create, edit, PDF preview) — after the past returns
 * (lib/mf/scheme-performance, fetched before the transaction):
 *
 *  1. stamps each MF line with what the firm recorded on its Scheme Master
 *     (Evaluate): its verdict, expense ratio and benchmark;
 *  2. on a family proposal, checks each named member belongs to the family
 *     and writes their name; everything below then reads THAT member's record;
 *  3. fills a "Stop SIP" / "Change SIP" line from the SIP itself (scheme,
 *     folio, amount, day);
 *  4. estimates the tax a switch / redemption would realise, FIFO over the
 *     client's own purchase lots at the NAV their valuation uses;
 *  5. checks the firm's proposal rules (Settings → Proposals): the cap on an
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
import { aboutSip, goesInto, isLeaving, isPortfolioChange, itemSipRaised, recommendationType } from "./items";
import { memberIdOf } from "./members-core";
import { familyPeople } from "./members";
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
  opts: {
    investorId?: string | null;
    /** A family proposal: lines may name its members. */
    familyId?: string | null;
    validate?: boolean;
    /** May this viewer open that client? Without it, everyone's record is read (a save by the server itself). */
    canRead?: (investorId: string) => Promise<boolean>;
  } = {}
): Promise<{ products: Line[]; errors: string[]; settings: ProposalSettings }> {
  let lines = (products ?? []) as Line[];
  const settings = await loadProposalSettings(tx, tenantId);
  lines = await stampSchemeFacts(tx, tenantId, lines);
  lines = await stampNfos(tx, lines);
  const named = await stampMembers(tx, tenantId, opts.familyId ?? null, lines);
  lines = named.lines;

  // Each line is about its member, else the recipient (or family head).
  const readable = new Map<string, boolean>();
  const mayRead = async (id: string) => {
    if (!readable.has(id)) readable.set(id, opts.canRead ? await opts.canRead(id) : true);
    return readable.get(id)!;
  };
  const people = [...new Set(lines.map((it) => memberIdOf(it) ?? opts.investorId ?? null).filter((x): x is string => !!x))];
  const errors = [...named.errors];
  for (const investorId of people) {
    const mine = (it: Line) => (memberIdOf(it) ?? opts.investorId) === investorId;
    if (!lines.some((it) => mine(it) && it?.kind === "mf" && isPortfolioChange(recommendationType(it as ProposalLineItem)))) continue;
    if (!(await mayRead(investorId))) continue;
    const sips = await stampSips(tx, tenantId, investorId, lines, mine);
    lines = sips.lines;
    errors.push(...sips.errors);
    try {
      lines = await stampTaxEstimates(tx, tenantId, investorId, lines, mine);
    } catch (e) {
      // An estimate is a courtesy — never a reason a proposal cannot be saved.
      console.warn("[proposals] tax estimate failed:", (e as Error)?.message);
    }
  }
  if (opts.validate === false) return { products: lines, errors: [], settings };
  return { products: lines, errors: [...errors, ...proposalRuleErrors(settings, lines)], settings };
}

/** The firm's rules a line breaks, as sentences the RM can act on. */
export function proposalRuleErrors(settings: ProposalSettings, lines: Line[]): string[] {
  const out = returnCapErrors(settings, lines);
  lines.forEach((it, i) => {
    if (it?.kind !== "mf") return;
    const rt = recommendationType(it as ProposalLineItem);
    const n = `Line ${i + 1}`;
    if (settings.rejectNeedsReason && !String(it.verdictReason ?? "").trim()) {
      if (it.firmVerdict === "reject" && (!isPortfolioChange(rt) || itemSipRaised(it))) {
        out.push(`${n}: the firm's review rated ${it.schemeName || "this scheme"} Reject. Give a reason to recommend it, or pick another scheme.`);
      }
      if (it.toFirmVerdict === "reject" && goesInto(rt)) {
        out.push(`${n}: the firm's review rated ${it.toSchemeName || "the target scheme"} Reject. Give a reason to recommend it, or pick another scheme.`);
      }
    }
    if (it.nfo && nfoClosed(it.nfo)) {
      out.push(`${n}: the new fund offer ${it.schemeName || "on this line"} closed on ${nfoDay(it.nfo.closesOn)}. Pick another scheme.`);
    }
    if (rt === "sip_stop") {
      if (!(Number(it.sipAmount) > 0)) out.push(`${n}: pick the SIP to stop, or enter its amount.`);
    }
    if (rt === "sip_change") {
      const was = Number(it.sipAmount) || 0, now = Number(it.newSipAmount) || 0;
      const moves = !!it.sipDay && Number(it.sipDay) !== Number(it.sipDayNow);
      if (!it.sipId) out.push(`${n}: pick the SIP to change from the client's running SIPs.`);
      else if (!(now > 0)) out.push(`${n}: enter the new SIP amount.`);
      else if (now === was && !moves) out.push(`${n}: the SIP stays as it is. Enter a new amount or a new day.`);
    }
    if (aboutSip(rt) && it.sipId && lines.findIndex((o) => o?.sipId === it.sipId) < i) out.push(`${n}: this SIP is already on another line.`);
    if (isLeaving(rt)) {
      if (!it.schemeCode) out.push(`${n}: pick the holding to ${rt === "switch" ? "switch out of" : "redeem"} from the client's schemes.`);
      if (!it.allUnits && !(Number(it.amount) > 0)) out.push(`${n}: enter the amount, or tick "All units".`);
      if (rt !== "redeem" && !String(it.toSchemeName ?? "").trim()) out.push(`${n}: pick the scheme to ${rt === "switch" ? "switch" : "invest the money"} into.`);
      if (rt !== "redeem" && it.toSchemeCode && String(it.toSchemeCode) === String(it.schemeCode)) out.push(`${n}: the money goes back into the same scheme. Pick another one.`);
    }
  });
  return out;
}

/** The member each family line names: only a live member of this family, by the name on their record. */
async function stampMembers(tx: Tx, tenantId: string, familyId: string | null, lines: Line[]): Promise<{ lines: Line[]; errors: string[] }> {
  if (!lines.some((it) => it?.memberId || it?.memberName)) return { lines, errors: [] };
  const people = familyId ? new Map((await familyPeople(tx, tenantId, familyId)).map((p) => [p.id, p.name])) : new Map<string, string>();
  const errors: string[] = [];
  const out = lines.map((it, i) => {
    if (!it?.memberId && !it?.memberName) return it;
    const { memberId, memberName: _typed, ...rest } = it;
    const name = memberId ? people.get(String(memberId)) : undefined;
    if (name) return { ...rest, memberId, memberName: name };
    if (familyId && memberId) errors.push(`Line ${i + 1}: that person is no longer in this family. Pick who the line is for.`);
    return rest;
  });
  return { lines: out, errors };
}

/** The day of the month a SIP row says it runs on. */
const sipDayOf = (v: string | null): number | undefined => {
  const d = Number(String(v ?? "").trim() || NaN);
  return Number.isInteger(d) && d >= 1 && d <= 31 ? d : undefined;
};

const RUNNING = new Set(["active", "pending", "paused"]);

/** "Stop SIP" and "Change SIP" lines take the scheme, folio, amount and day from the SIP itself. */
async function stampSips(tx: Tx, tenantId: string, investorId: string, lines: Line[], mine: (it: Line) => boolean): Promise<{ lines: Line[]; errors: string[] }> {
  const onSip = (it: Line) => mine(it) && it?.kind === "mf" && aboutSip(recommendationType(it as ProposalLineItem)) && it.sipId;
  if (!lines.some(onSip)) return { lines, errors: [] };
  const rows = (await tx.execute(sql`
    SELECT id, scheme_name AS "schemeName", folio_number AS "folioNumber", amc_name AS "amcName", amount, frequency, status,
           sip_date AS "day"
      FROM sips WHERE tenant_id = ${tenantId}::uuid AND investor_id = ${investorId}::uuid
  `)).rows as Array<{ id: string; schemeName: string | null; folioNumber: string | null; amcName: string | null; amount: string; frequency: string; status: string; day: string | null }>;
  const by = new Map(rows.map((r) => [r.id, r]));
  const errors: string[] = [];
  const out = lines.map((it, i) => {
    if (!onSip(it)) return it;
    const verb = recommendationType(it as ProposalLineItem) === "sip_stop" ? "stop" : "change";
    const s = by.get(String(it.sipId));
    if (!s) {
      errors.push(`Line ${i + 1}: pick the SIP to ${verb} from the client's running SIPs.`);
      return it;
    }
    if (!RUNNING.has(s.status)) errors.push(`Line ${i + 1}: the SIP in ${s.schemeName ?? "this scheme"} is not running any more. Remove the line.`);
    return {
      ...it,
      schemeName: s.schemeName || it.schemeName,
      folioNumber: s.folioNumber || it.folioNumber,
      amcName: s.amcName || it.amcName,
      sipAmount: Number(s.amount) || it.sipAmount,
      sipFrequency: s.frequency,
      sipDayNow: sipDayOf(s.day),
    };
  });
  return { lines: out, errors };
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

async function stampTaxEstimates(tx: Tx, tenantId: string, investorId: string, lines: Line[], mine: (it: Line) => boolean): Promise<Line[]> {
  const exits = (it: Line) => mine(it) && it?.kind === "mf" && isLeaving(recommendationType(it as ProposalLineItem)) && !!it.schemeCode;
  if (!lines.some(exits)) return lines;

  const valuation = await valueInvestorCached(tx, investorId);
  const group = (await loadFirmTxGroups(tx, { tenantId, investorId })).get(investorId);
  const open = group ? fifoOpenLots(group.rows, currentFyStartYear()).open : [];
  const today = new Date();
  const asOf = today.toISOString().slice(0, 10);

  return lines.map((it) => {
    if (!exits(it)) return it;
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
