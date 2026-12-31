/**
 * WCA CRM's requests for quotation → Aina's (lib/insurance/rfq), the pure part
 * (2026-12-31, We Care only). A row is what WCA's own RFQ page works with.
 * tests/wca-rfq-import.test.ts covers it. An answer with no field here goes to
 * the team's notes: nothing WCA recorded is dropped without a trace.
 */

import { cleanDetails, cleanSchedules, cleanTerms, coversFor, scheduleSum, type Answers, type Priority, type Schedules } from "@/lib/insurance/rfq/form";
import type { RfqNature } from "@/lib/insurance/rfq/core";
import { txt, wcaInsurer, wcaPolicyType, type WcaRow } from "./map";

export type WcaRfqExport = { source: "wca-rfqs"; version: number; exportedAt: string; rfqs: WcaRow[] };

export type WcaRfqQuote = {
  insurer: string; email: string | null; quoted: boolean; asked: boolean; premium: number | null; terms: Answers; covers: string[]; picked: boolean; approved: boolean;
};
export type WcaRfq = {
  wcaId: string; rfqNo: string; client: { id: string; client_name: string; mobile: string; email: string }; owner: string; createdAt: string;
  policyType: string; nature: RfqNature; priority: Priority; details: Answers; schedules: Schedules; sumInsured: number | null; covers: string[];
  notes: string | null; internalNotes: string | null; quoteDueOn: string | null; sharedAt: string | null; paymentLink: string | null;
  quotes: WcaRfqQuote[];
  /** Where it stands: still being quoted, chosen and waiting for the policy, done, or lost. */
  state: "open" | "policy" | "won" | "lost"; lostReason: string | null;
  /** WCA's own policy ids: the one being renewed, and the one that came of it. */
  renewsWca: string | null; madeWca: string | null;
};

const read = (v: unknown): unknown => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return null; } };
const list = (v: unknown): unknown[] => { const x = read(v); return Array.isArray(x) ? x : []; };
const record = (v: unknown): Record<string, unknown> => { const x = read(v); return x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {}; };
const names = (v: unknown) => [...new Set(list(v).map((x) => txt(typeof x === "string" ? x : (x as { name?: unknown } | null)?.name)).filter(Boolean))];
const num = (v: unknown) => { const n = Number(String(v ?? "").replace(/[,₹\s]/g, "")); return Number.isFinite(n) && n > 0 ? n : null; };
const day = (v: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(txt(v)) ? txt(v).slice(0, 10) : null);
/** WCA writes the clock on the office wall. */
const moment = (v: unknown): string | null => { const s = txt(v); if (!day(s)) return null; const t = /[ T](\d{2}:\d{2})/.exec(s)?.[1] ?? "10:00"; return `${s.slice(0, 10)}T${t}:00+05:30`; };

const TYPES: Record<string, string> = { "retail health": "health", liability: "general_other", engineering: "general_other", other: "general_other", "group term life": "life_other", marine: "marine", home: "home", burglary: "burglary", "personal accident": "personal_accident" };
const NATURES: Record<string, RfqNature> = { new: "new", renewal: "renewal", rollover: "port", endorsement: "endorsement" };
/** WCA's names for answers Aina keeps under another. */
const SAME: Record<string, string> = { mfg_year: "year", ncb_pct: "ncb", business: "trade", location: "address", rh_type: "plan_type", expected_premium: "" };
/** Worked out from the tables, links, or read on their own below. */
const NOT_ANSWERS = new Set(["total_si", "total_employees", "wage_roll", "total_members", "eldest_age", "message", "renewal_policy_id", "si_per_family", "policy_id"]);
const MOTOR_COVER: Array<[RegExp, string]> = [[/od/i, "Own Damage (OD) Only"], [/tp|third/i, "Third Party (TP) Only"], [/1\s*\+\s*3/, "Bundled (1+3)"], [/1\s*\+\s*5/, "Bundled (1+5)"], [/pack|comp/i, "Package (Comprehensive)"]];
export const isWcaFile = (key: string) => /(_doc|_docs|_name)$/.test(key) && key !== "nominee_name";

export function mapWcaRfq(w: WcaRow): WcaRfq {
  const raw = record(w.details), category = txt(w.category), said = txt(w.policy_type), product = txt(w.product);
  const policyType = TYPES[category.toLowerCase()] ?? wcaPolicyType(category, w.insurance_line), notes: string[] = [];

  const given: Record<string, unknown> = {}, tables: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (isWcaFile(k) || NOT_ANSWERS.has(k) || v == null || v === "") continue;
    if (Array.isArray(v)) tables[k] = v; else given[SAME[k] ?? k] = v;
  }
  if (given.ncb != null) given.ncb = `${String(given.ncb).replace(/[^0-9]/g, "")}%`;
  if (policyType === "motor") {
    if (said) given.cover_type = MOTOR_COVER.find(([re]) => re.test(said))?.[1] ?? said;
    if (num(w.requested_idv)) given.idv = num(w.requested_idv);
  } else if (policyType === "general_other") {
    if (/^(liability|engineering)$/i.test(category)) given.line = category[0].toUpperCase() + category.slice(1).toLowerCase();
    else if (/^(car|ear|cpm|eei|mb)$/i.test(said)) given.line = "Engineering";
    if (/^ear$/i.test(said)) given.eng_type = "Erection All Risks (EAR)"; else if (/^car$/i.test(said)) given.eng_type = "Contractors All Risks (CAR)";
    else if (/^liability$/i.test(category) && said) given.liability_type = said;
    given.requirement = txt(w.requirement) || product;
  } else if (said) given.cover_type = said;

  const details = cleanDetails(policyType, given), schedules = cleanSchedules(policyType, tables);
  // What Aina has no field for.
  for (const [k, v] of Object.entries(given)) if (!(k in details) && txt(v)) notes.push(`${k === "cover_type" ? "Policy type" : label(k)}: ${txt(v)}`);
  for (const [k, v] of Object.entries(tables)) if (!schedules[k] && (v as unknown[]).length) notes.push(`${label(k)}: ${(v as Array<Record<string, unknown>>).map((r) => (r && typeof r === "object" ? Object.values(r).map(txt).filter(Boolean).join(" ") : txt(r))).join("; ")}`);

  const offered = new Set(coversFor(policyType, details.line));
  const quotes: WcaRfqQuote[] = [], seen = new Set<string>();
  let picked = false, approvedBy = "";
  for (const x of list(w.insurers) as WcaRow[]) {
    const own = txt(x.insurer);
    if (!own) continue;
    // Two branches of one insurer stay two rows.
    let insurer = wcaInsurer(own);
    if (seen.has(insurer.toLowerCase())) insurer = own;
    for (let i = 2; seen.has(insurer.toLowerCase()); i++) insurer = `${own} (${i})`;
    seen.add(insurer.toLowerCase());
    const premium = num(x.premium), quoted = txt(x.status) === "Quoted" && premium != null, approved = quoted && !!x.client_approved;
    const mine = quoted && !picked && (!!x.selected || approved);
    if (mine) picked = true;
    if (approved) approvedBy = [`${insurer} approved by the client`, txt(x.approved_by), txt(x.approved_at)].filter(Boolean).join(", ");
    if (txt(x.remark) || txt(x.decline_reason)) notes.push(`${insurer}: ${[txt(x.remark), txt(x.decline_reason)].filter(Boolean).join(". ")}`);
    quotes.push({
      insurer, email: list2(x.email), quoted, asked: quoted || txt(w.status) === "Sent", premium: quoted ? premium : null,
      terms: quoted ? cleanTerms(policyType, { ...record(x.terms), idv: num(x.idv), ncb: txt(x.ncb), od: num(x.od_premium), tp: num(x.tp_premium), addon: num(x.addon_premium), rate: num(x.wc_rate), basic: num(x.wc_basic), medical: num(x.wc_medical) }) : {},
      covers: quoted ? names(x.addons_incl) : [], picked: mine, approved,
    });
  }
  // The client's own choice is the one that stands.
  if (quotes.some((q) => q.approved)) { const one = quotes.find((q) => q.approved)!; for (const q of quotes) { q.picked = q === one; q.approved = q === one; } }

  const status = txt(w.status), policyStatus = txt(w.policy_status).toLowerCase(), reason = txt(w.not_approved_reason);
  const state = status === "Lost" ? "lost" : status === "Closed" ? (policyStatus === "issued" || policyStatus === "completed" ? "won" : "policy") : "open";
  if (txt(w.remarks)) notes.unshift(txt(w.remarks));
  if (approvedBy) notes.push(approvedBy);
  if (day(w.paid_at)) notes.push(`Paid on ${day(w.paid_at)}`);
  if (reason && state !== "lost") notes.push(`Not approved: ${reason}`);
  if (txt(w.policy_no) && state !== "open") notes.push(`Policy no. ${txt(w.policy_no)}`);
  const covers = names(w.add_ons), link = txt(w.payment_link);
  if (link && !/^https?:\/\//i.test(link)) notes.push(`Payment link: ${link}`);
  const id = (v: unknown) => { const s = txt(v); return /^[1-9][0-9]*$/.test(s) ? s : null; };

  return {
    wcaId: txt(w.id), rfqNo: txt(w.rfq_no), client: { id: txt(w.id), client_name: txt(w.client_name), mobile: txt(w.mobile), email: txt(w.email) }, owner: txt(w.assigned_to),
    createdAt: moment(w.created_at) ?? new Date().toISOString(), policyType, nature: NATURES[txt(w.policy_nature).toLowerCase()] ?? "new",
    priority: (["high", "medium", "low"].includes(txt(w.priority).toLowerCase()) ? txt(w.priority).toLowerCase() : "medium") as Priority,
    details, schedules, sumInsured: num(w.sum_assured) ?? num(raw.si_per_family) ?? (scheduleSum(schedules) || num(raw.total_si)) ?? (policyType === "motor" ? null : num(w.requested_idv)),
    covers: [...covers.filter((c) => offered.has(c)), ...covers.filter((c) => !offered.has(c))], notes: txt(raw.message) || (policyType === "general_other" ? null : txt(w.requirement)) || null, internalNotes: notes.join("\n").slice(0, 4000) || null,
    quoteDueOn: day(w.quote_send_date), sharedAt: moment(w.quote_sent_at), paymentLink: /^https?:\/\//i.test(link) ? link : null, quotes, state,
    lostReason: state === "lost" ? reason || "No reason recorded in WCA" : null, renewsWca: id(raw.renewal_policy_id) ?? id(w.renewal_of), madeWca: id(w.policy_id),
  };
}

const label = (k: string) => k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
/** One or several addresses, as Aina keeps them. */
const list2 = (v: unknown) => txt(v).split(/[,;\s]+/).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).join(", ") || null;

export type WcaRfqFile = { name: string; data: string } & ({ slot: string } | { insurer: string });
/**
 * The papers in a WCA row (data addresses): slot, or whose quotation it is.
 * Aadhaar copies are not brought over: they are not needed for a quote.
 */
export function wcaRfqFiles(w: WcaRow): WcaRfqFile[] {
  const d = record(w.details), out: WcaRfqFile[] = [];
  const add = (to: { slot: string } | { insurer: string }, data: unknown, name: unknown, other: string) => { if (typeof data === "string" && data.startsWith("data:")) out.push({ ...to, data, name: named(txt(name) || other, data) }); };
  for (const [slot, label] of [["rc", "RC book"], ["prev", "Previous policy"], ["gst", "GST certificate"], ["pan", "PAN card"]] as const) add({ slot }, d[`${slot}_doc`], d[`${slot}_name`], label);
  for (const x of list(d.other_docs) as WcaRow[]) add({ slot: "other" }, x?.doc, x?.name, "Document");
  const quotes = mapWcaRfq(w).quotes, rows = (list(w.insurers) as WcaRow[]).filter((x) => txt(x.insurer));
  rows.forEach((x, i) => add({ insurer: quotes[i].insurer }, x.quote_doc, x.quote_name, `Quotation ${quotes[i].insurer}`));
  return out;
}
const EXT: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const named = (name: string, data: string) => (/\.[a-z0-9]{2,5}$/i.test(name) ? name : `${name}.${EXT[data.slice(5, data.indexOf(";"))] ?? "pdf"}`);

/** The row without its files: what the import itself reads. */
export function withoutFiles(w: WcaRow): WcaRow {
  return {
    ...w,
    details: Object.fromEntries(Object.entries(record(w.details)).filter(([k]) => !isWcaFile(k))),
    insurers: (list(w.insurers) as WcaRow[]).map(({ quote_doc: _doc, quote_name: _name, ...x }) => x),
  };
}
