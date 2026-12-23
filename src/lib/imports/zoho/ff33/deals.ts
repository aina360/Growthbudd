/**
 * FinFreedom33's Zoho "Trxs Flows" (the Deals module) → Business Entries (2026-12-23). Pure.
 *
 * One Deal is one entry, keyed `MFT-FF-<Zoho id>` in the entry's notes ("Zoho MFT-FF-…"), which is what
 * the shared business importer dedupes on, so a second run adds only new Deals.
 *
 * How a Deal counts (the firm's flow, written down for the preview — nothing is hidden):
 *   Trx Approved, Trx Reconciled and Updated   → CONFIRMED  (counted in targets and incentives)
 *   Trx Rejected, or Trx_Status = Rejected     → CANCELLED  (kept for the record, never counted)
 *   Trx Link, Trx Retrigger, and every stage before a transaction (Positive Case, On Boarding,
 *   Risk Profiling, Proposal Stage, no stage)  → DRAFT      (not counted until a person confirms)
 * A Deal with no transaction in it at all (no subform line, no Trx_Type1 / amount) is listed as not
 * brought in, with the reason; the Deal stays in the read-only Zoho copy.
 */

import type { BusinessPlan, PlannedEntry, PlannedLine, AssetClass } from "../business";
import { isoDate, zohoId } from "../values";
import { num, ref } from "../modules";
import { na } from "./contacts";

type Rec = Record<string, unknown>;

export const DEAL_COUNTED_STAGES = ["trx approved", "trx reconciled and updated"];
export const DEAL_REJECTED_STAGES = ["trx rejected"];

export function dealStatus(stage: string, trxStatus: string): "draft" | "confirmed" | "cancelled" {
  const s = stage.trim().toLowerCase();
  if (DEAL_REJECTED_STAGES.includes(s) || /reject/i.test(trxStatus)) return "cancelled";
  if (DEAL_COUNTED_STAGES.includes(s)) return "confirmed";
  return "draft";
}

const ASSET: Record<string, AssetClass> = { equity: "equity", hybrid: "hybrid", liquid: "liquid" };

type LineType = PlannedLine["txnType"];
const LINE_TYPE: Array<[RegExp, LineType, string | null]> = [
  [/^sip stop$/i, "sip_stop", null],
  [/^sip( add)?$/i, "sip", null],
  [/^(purchase|fresh purchase|lumpsum)$/i, "lumpsum", null],
  [/^redemption$/i, "redemption", null],
  [/^switch( trx)?$/i, "switch", null],
  [/^stp$/i, "stp", null],
  [/^swp$/i, "swp", null],
  [/^cob$/i, "lumpsum", "Broker Code Change in Our Code"],
];

const baseLine = { typeLabel: null, fromSchemeName: null, fromAssetClass: null, frequency: null, sipDate: null, notes: null, rtaNotApplicable: null } as const;

function line(type: string, scheme: string, amount: number, assetText: string, note: string | null): PlannedLine | null {
  const hit = LINE_TYPE.find(([re]) => re.test(type.trim()));
  if (!hit) return null;
  const [, txnType, label] = hit;
  return {
    ...baseLine,
    schemeName: (scheme || "Scheme not recorded").slice(0, 250),
    txnType,
    typeLabel: label,
    amount,
    assetClass: ASSET[assetText.trim().toLowerCase()] ?? null,
    frequency: txnType === "sip" ? "monthly" : null,
    notes: note,
    rtaNotApplicable: label ? `${label} (Zoho)` : null,
  };
}

/** The Transaction_Flow subform of a Deal (its rows are Scheme_Name, Amount, Type, Transaction_Type, Status). */
function subformRows(r: Rec): Rec[] {
  const v = r.Transaction_Flow;
  return Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Rec[]) : [];
}

export function planFf33Deals(deals: Rec[], now: Date = new Date()): BusinessPlan & { stages: Array<{ value: string; count: number }>; unmatchedTypes: Array<{ value: string; count: number }> } {
  const plan: BusinessPlan = { entries: [], skipped: [], zohoTotals: { purchase: 0, redemption: 0, sipAdded: 0, sipStop: 0 }, orphanLines: 0 };
  const stages = new Map<string, number>();
  const unmatched = new Map<string, number>();
  for (const d of deals) {
    const id = zohoId(d.id);
    const mft = `MFT-FF-${id}`;
    const stage = na(d.Stage);
    const trxStatus = na(d.Trx_Status);
    const status = dealStatus(stage, trxStatus);
    stages.set(`${stage || "(no stage)"} → ${status}`, (stages.get(`${stage || "(no stage)"} → ${status}`) ?? 0) + 1);

    const lines: PlannedLine[] = [];
    for (const row of subformRows(d)) {
      const type = na(row.Type);
      const amount = num(row.Amount);
      const l = line(type, ref(row.Scheme_Name).name || na(row.Scheme_Name), amount, na(row.Transaction_Type), na(row.Status) ? `Zoho status: ${na(row.Status)}` : null);
      if (!l) {
        unmatched.set(type || "(no type)", (unmatched.get(type || "(no type)") ?? 0) + 1);
        continue;
      }
      lines.push(l);
    }
    // No subform line: the Deal's own transaction type and amount are the one line.
    if (!lines.length) {
      const t = na(d.Trx_Type1);
      const amount = num(d.Amount);
      const norm = /^fresh purchase$/i.test(t) ? "Purchase" : /^sip$/i.test(t) ? "SIP Add" : /^sip stop$/i.test(t) ? "SIP Stop" : /^switch trx$/i.test(t) ? "Switch" : t;
      const l = t ? line(norm, "", amount, "", null) : null;
      if (l && amount > 0) lines.push(l);
      else if (t && !l) unmatched.set(t, (unmatched.get(t) ?? 0) + 1);
    }
    if (!lines.length) {
      plan.skipped.push({ mft, reason: stage ? `No transaction on the Deal (stage ${stage}) — stays in the Zoho copy` : "No transaction on the Deal — stays in the Zoho copy" });
      continue;
    }
    const businessDate = isoDate(d.Unit_Trx_Date) ?? isoDate(d.Closing_Date) ?? isoDate(d.Stage_Modified_Time) ?? isoDate(d.Created_Time);
    if (!businessDate) {
      plan.skipped.push({ mft, reason: "No date on the Deal" });
      continue;
    }
    for (const l of lines) {
      if (l.txnType === "lumpsum" || l.txnType === "switch") plan.zohoTotals.purchase += l.amount;
      if (l.txnType === "redemption") plan.zohoTotals.redemption += l.amount;
      if (l.txnType === "sip") plan.zohoTotals.sipAdded += l.amount;
      if (l.txnType === "sip_stop") plan.zohoTotals.sipStop += l.amount;
    }
    const contact = ref(d.Contact_Name);
    const notes = [
      `Zoho ${mft}`,
      na(d.Deal_Name),
      stage ? `Stage: ${stage}` : "",
      trxStatus ? `Trx status: ${trxStatus}` : "",
      na(d.Trx_ID) ? `Trx ID: ${na(d.Trx_ID)}` : "",
      na(d.Trx_Conformation_ID) ? `Confirmation: ${na(d.Trx_Conformation_ID)}` : "",
      na(d.Remarks_if_Rejected) ? `Rejected: ${na(d.Remarks_if_Rejected)}` : "",
      na(d.Clients_Owner) ? `Client owner: ${na(d.Clients_Owner)}` : "",
      na(d.Description),
    ].filter(Boolean).join(" · ").slice(0, 4000);
    const entry: PlannedEntry = {
      mft,
      product: "mutual_fund",
      ownerText: ref(d.Owner).name,
      associate: "",
      clientZohoId: contact.id,
      clientName: contact.name,
      businessDate,
      platform: null,
      notes,
      lines,
      status,
    };
    plan.entries.push(entry);
  }
  void now;
  return {
    ...plan,
    stages: [...stages.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count),
    unmatchedTypes: [...unmatched.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count),
  };
}
