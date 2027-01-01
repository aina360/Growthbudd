/**
 * From the client's yes to the policy (flag "insuranceIssuance"): what has been
 * done, whose turn it is, and what each action changes. Pure: no database, no
 * React (tests/insurance-issuance.test.ts).
 *
 *   request to the insurer → proposal, checked → payment → medical and
 *   underwriting, when the insurer asks → policy, sent to the client
 *
 * Times are ISO instants; days are YYYY-MM-DD in India.
 */

import { formatMoney } from "@/lib/format";

export const ISSUANCE_FLAG = "insuranceIssuance";
export class IssuanceError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
const need = (ok: unknown, message: string, status = 409): void => { if (!ok) throw new IssuanceError(message, status); };

/** A document of the client (compliance_documents). */
export type FileRef = { id: string; name: string };
export type Party = "us" | "insurer" | "client" | "";
export const PARTY: Record<Exclude<Party, "">, string> = { us: "To do by us", insurer: "Waiting for the insurer", client: "Waiting for the client" };

export const MEDICAL_STATUS = [["pending", "Not fixed yet"], ["scheduled", "Date fixed"], ["done", "Done"]] as const;
export type MedicalStatus = (typeof MEDICAL_STATUS)[number][0];
export const UW_STATUS = [
  ["with", "With the underwriter"], ["query", "Query raised"], ["accepted", "Accepted"], ["conditions", "Accepted with conditions"], ["postponed", "Postponed"], ["rejected", "Declined"],
] as const;
export type UwStatus = (typeof UW_STATUS)[number][0];
export const PAY_MODES = [["online", "Online"], ["cheque", "Cheque"], ["cash", "Cash"], ["ecs", "ECS / auto-debit"]] as const;
export type PayMode = (typeof PAY_MODES)[number][0];

export type Paid = { on: string; amount: number; mode: PayMode; ref: string; files: FileRef[]; at: string };
/** `postponed`: sent back while the insurer waits, so it is paid again when the proposal goes again; `again` says it went. */
export type Refund = { insurer: string; amount: number; at: string; on?: string; ref?: string; postponed?: true; again?: true };
export type LogLine = { at: string; by: string; text: string };
export type Process = {
  insurer: string;
  /** When this quote was approved, as far as we know. */
  startedAt: string;
  sent?: { at: string; to: string; note: string };
  /** The insurer issues without a proposal to check. */
  noProposal: boolean;
  proposals: Array<{ v: number; file: FileRef; at: string }>;
  /** Corrections asked of the insurer. */
  changes: Array<{ at: string; note: string; mailed: boolean }>;
  /** The client asked to check version `v`. */
  check?: { v: number; at: string; to: string; openedAt?: string; answeredAt?: string; ok?: boolean; note?: string };
  finalAt?: string;
  /** No url: the insurer sends its own link. */
  link?: { url: string; at: string; dueOn: string; to: string };
  paid?: Paid;
  medical: { need: boolean; status: MedicalStatus; on: string; note: string; files: FileRef[]; at: string };
  uw: {
    need: boolean; status: UwStatus | ""; note: string; at: string; extra: number | null; again: string;
    /** The client accepted the conditions. */
    agreedAt?: string; extraLink?: { url: string; at: string; dueOn: string; to: string }; extraPaid?: Paid;
  };
  refunds: Refund[];
  rejections: Array<{ insurer: string; reason: string; at: string }>;
  policy?: { id: string; no: string; file: FileRef; at: string; mailedAt?: string };
  log: LogLine[];
};

const LOG_MAX = 200;
/** Life and health cover is decided by an underwriter, often after a medical. */
const UNDERWRITTEN = new Set(["health", "critical_illness", "term", "endowment", "money_back", "ulip", "life_other"]);
export const fresh = (insurer: string, policyType: string, now: string): Process => ({
  insurer, startedAt: now, noProposal: false, proposals: [], changes: [],
  medical: { need: UNDERWRITTEN.has(policyType), status: "pending", on: "", note: "", files: [], at: "" },
  uw: { need: UNDERWRITTEN.has(policyType), status: "", note: "", at: "", extra: null, again: "" },
  refunds: [], rejections: [], log: [],
});
/** A row's jsonb, with whatever an older one lacks. */
export function readProcess(raw: unknown, insurer: string, policyType: string, now: string): Process {
  const base = fresh(insurer, policyType, now), p = (raw && typeof raw === "object" ? raw : {}) as Partial<Process>;
  return { ...base, ...p, insurer: p.insurer || insurer, medical: { ...base.medical, ...p.medical }, uw: { ...base.uw, ...p.uw } };
}

/** What the opportunity's own journey already shows, so a step recorded there is not asked again. */
export type Facts = { open: boolean; proposalDone: boolean; paidDone: boolean; policyDone: boolean; sentDone: boolean };

export type Next = { step: string; on: Party; since: string | null; text: string };
const NOTHING: Next = { step: "", on: "", since: null, text: "" };
const last = <T,>(a: readonly T[]): T | undefined => a[a.length - 1];
const dmy = (d: string) => d.slice(0, 10).split("-").reverse().join("-");
export const proposalSettled = (p: Process, f: Facts): boolean => !!p.finalAt || p.noProposal || f.proposalDone;
export const isPaid = (p: Process, f: Facts): boolean => !!p.paid || f.paidDone;
/** Asked for a correction after the newest version came. */
const correcting = (p: Process) => { const c = last(p.changes), v = last(p.proposals); return !!c && (!v || c.at > v.at); };
export const dueRefunds = (p: Process): Refund[] => p.refunds.filter((r) => !r.on);
/** The premium is back with the client while this insurer's decision waits. */
export const cameBack = (p: Process): Refund | undefined => p.refunds.find((r) => r.postponed && r.on && !r.again && r.insurer === p.insurer);

export function nextOf(p: Process, f: Facts): Next {
  const at = (step: string, on: Party, since: string | null | undefined, text: string): Next => ({ step, on, since: since || null, text });
  if (!f.open) return NOTHING;
  if (p.policy || f.policyDone) return f.sentDone || p.policy?.mailedAt ? NOTHING : at("policy", "us", p.policy?.at, "Send the policy to the client");
  if (p.uw.status === "rejected") return at("underwriting", "us", p.uw.at, dueRefunds(p).length ? "Get the refund, or pick another insurer" : "Pick another insurer");
  if (p.uw.status === "postponed") return at("underwriting", "insurer", p.uw.at, p.uw.again ? `Submit again on ${dmy(p.uw.again)}` : "Postponed by the insurer");
  if (!proposalSettled(p, f)) {
    const v = last(p.proposals), c = p.check && v && p.check.v === v.v ? p.check : undefined;
    if (!p.sent && !v) return at("request", "us", p.startedAt, "Send the request to the insurer");
    if (!v || correcting(p)) return at("proposal", "insurer", last(p.changes)?.at ?? p.sent?.at, v ? "Corrected proposal from the insurer" : "Proposal from the insurer");
    if (c && !c.answeredAt) return at("proposal", "client", c.at, "Client to check the proposal");
    if (c && c.ok === false) return at("proposal", "us", c.answeredAt, "Client asked for a correction");
    return at("proposal", "us", v.at, "Check the proposal");
  }
  if (!isPaid(p, f)) return p.link ? at("payment", "client", p.link.at, "Client to pay") : at("payment", "us", p.finalAt ?? p.sent?.at ?? p.startedAt, "Send the payment link");
  const paidAt = p.paid?.at;
  if (p.uw.status === "query") return at("underwriting", "client", p.uw.at, "Client to answer the insurer's query");
  if (p.uw.status === "conditions" && !p.uw.agreedAt) return at("underwriting", "client", p.uw.at, "Client to accept the insurer's terms");
  if (p.uw.status === "conditions" && p.uw.extra && !p.uw.extraPaid) return at("underwriting", "client", p.uw.extraLink?.at ?? p.uw.agreedAt, "Client to pay the extra premium");
  if (p.medical.need && p.medical.status !== "done") {
    return at("medical", "insurer", p.medical.at || paidAt, p.medical.status === "scheduled" && p.medical.on ? `Medical on ${dmy(p.medical.on)}` : "Medical check to be fixed");
  }
  if (p.uw.need && p.uw.status !== "accepted" && p.uw.status !== "conditions") return at("underwriting", "insurer", p.uw.at || p.medical.at || paidAt, "Insurer's decision");
  return at("policy", "insurer", p.uw.extraPaid?.at ?? p.uw.agreedAt ?? (p.uw.at || p.medical.at || paidAt), "Policy from the insurer");
}

/** The steps from the client's yes to the policy, in order. */
export const ISSUANCE_STEPS = [["request", "Request"], ["proposal", "Proposal"], ["payment", "Payment"], ["medical", "Medical"], ["underwriting", "Underwriting"], ["policy", "Policy"]] as const;
export type StepView = { key: string; label: string; state: "done" | "now" | "todo" };
export function stepsOf(p: Process, f: Facts): StepView[] {
  const now = nextOf(p, f).step, issued = !!p.policy || f.policyDone;
  const rows: Array<[string, string, boolean, boolean]> = [
    ["request", "Request", !!p.sent || p.proposals.length > 0 || proposalSettled(p, f), true],
    ["proposal", "Proposal", proposalSettled(p, f), !p.noProposal],
    ["payment", "Payment", isPaid(p, f), true],
    ["medical", "Medical", p.medical.status === "done" || issued, p.medical.need],
    ["underwriting", "Underwriting", issued || p.uw.status === "accepted" || (p.uw.status === "conditions" && !!p.uw.agreedAt && (!p.uw.extra || !!p.uw.extraPaid)), p.uw.need || !!p.uw.status],
    ["policy", "Policy", issued && (f.sentDone || !!p.policy?.mailedAt), true],
  ];
  return rows.filter(([, , , show]) => show).map(([key, label, done]) => ({ key, label, state: key === now ? "now" : done ? "done" : "todo" }));
}

// ── Actions ──────────────────────────────────────────────────────────────

export type Action =
  | { do: "requested"; to: string; note?: string | null }
  | { do: "no_proposal" } | { do: "need_proposal" }
  | { do: "proposal"; file: FileRef }
  | { do: "final" }
  | { do: "changes"; note: string; mailed: boolean }
  | { do: "check_sent"; to: string }
  | { do: "check_answer"; ok: boolean; note?: string | null; by: string }
  | { do: "link"; url?: string | null; dueOn?: string | null; to: string; extra?: boolean }
  | { do: "paid"; on: string; amount: number; mode: PayMode; ref?: string | null; files: FileRef[]; extra?: boolean }
  | { do: "medical"; need: boolean; status: MedicalStatus; on?: string | null; note?: string | null; files: FileRef[] }
  | { do: "underwriting"; status: UwStatus; note?: string | null; extra?: number | null; again?: string | null; refund?: number | null }
  | { do: "uw_off" }
  | { do: "agreed" }
  | { do: "answered"; note?: string | null }
  | { do: "resubmit" }
  | { do: "refunded"; index: number; amount: number; on: string; ref?: string | null }
  | { do: "undo_decline" }
  | { do: "another_insurer"; insurer: string }
  | { do: "policy"; id: string; no: string; file: FileRef }
  | { do: "policy_sent"; to: string };

export type Ctx = { now: string; today: string; policyType: string; facts: Facts };
const label = (list: readonly (readonly [string, string])[], k: string) => list.find(([x]) => x === k)?.[1] ?? k;
const line = (parts: Array<string | null | undefined | false>) => parts.filter(Boolean).join(", ");

/** The process after an action, and what the log says about it. Throws what is wrong with it. */
export function applyAction(before: Process, a: Action, c: Ctx): { process: Process; log: string } {
  const p: Process = structuredClone(before), { now, facts: f } = c, note = "note" in a ? a.note?.trim() ?? "" : "";
  // The money may come back after the policy came from another insurer.
  need(f.open || a.do === "refunded", "This opportunity is already closed.");
  const done = (log: string) => ({ process: p, log });
  const issued = !!p.policy || f.policyDone;
  if (a.do !== "policy_sent" && a.do !== "refunded") need(!issued, "The policy is already issued.");
  // A later step does not start before the proposal is settled and paid for.
  const settled = () => need(proposalSettled(p, f), "Finish the proposal first.");
  const money = () => need(isPaid(p, f), "Record the payment first.");
  const live = () => need(p.uw.status !== "rejected", "The insurer has declined. Pick another insurer first.");

  switch (a.do) {
    case "requested":
      live();
      p.sent = { at: now, to: a.to, note };
      return done(a.to ? `Request sent to ${p.insurer} (${a.to})` : `Request sent to ${p.insurer} outside the CRM`);
    case "no_proposal":
      need(!isPaid(p, f), "The payment is already recorded.");
      p.noProposal = true;
      return done("No proposal needed from the insurer");
    case "need_proposal":
      need(!isPaid(p, f), "The payment is already recorded.");
      p.noProposal = false;
      return done("Proposal needed after all");
    case "proposal": {
      live();
      need(!isPaid(p, f), "The payment is already recorded.");
      const v = (last(p.proposals)?.v ?? 0) + 1;
      p.proposals.push({ v, file: a.file, at: now });
      p.noProposal = false;
      delete p.finalAt;
      return done(`Proposal version ${v} received`);
    }
    case "final": {
      const v = last(p.proposals);
      need(v, "Upload the proposal first.");
      need(!correcting(p), "A correction was asked for. Upload the corrected proposal first.");
      p.finalAt = now;
      return done(`Proposal version ${v!.v} is final`);
    }
    case "changes":
      need(last(p.proposals), "Upload the proposal first.");
      need(!isPaid(p, f), "The payment is already recorded.");
      need(note, "Write what is to be corrected.", 400);
      p.changes.push({ at: now, note, mailed: a.mailed });
      delete p.finalAt;
      return done(`Correction asked of ${p.insurer}: ${note}`);
    case "check_sent": {
      const v = last(p.proposals);
      need(v && !correcting(p), "Upload the proposal first.");
      need(!isPaid(p, f), "The payment is already recorded.");
      p.check = { v: v!.v, at: now, to: a.to };
      return done(a.to ? `Proposal version ${v!.v} sent to the client to check (${a.to})` : `Link to check proposal version ${v!.v} made for the client`);
    }
    case "check_answer": {
      const v = last(p.proposals);
      need(p.check && v && p.check.v === v.v && !correcting(p), "The proposal has changed since. Ask for the new one.");
      need(!isPaid(p, f), "The payment is already recorded.");
      need(a.ok || note, "Write what is to be corrected.", 400);
      p.check = { ...p.check!, answeredAt: now, ok: a.ok, note };
      if (a.ok) p.finalAt = now; else delete p.finalAt;
      return done(a.ok ? `${a.by} confirmed proposal version ${v!.v}` : `${a.by} asked for a correction: ${note}`);
    }
    case "link": {
      live(); settled();
      if (a.extra) {
        need(p.uw.status === "conditions" && p.uw.extra, "No extra premium was asked for.");
        need(p.uw.agreedAt, "The client has not accepted the terms yet.");
        need(!p.uw.extraPaid, "The extra premium is already recorded.");
      } else need(!isPaid(p, f), "The payment is already recorded.");
      const url = a.url?.trim() ?? "";
      need(!url || /^https:\/\/[^\s<>"']+\.[^\s<>"']+$/i.test(url), "The payment link must start with https://", 400);
      const link = { url, at: now, dueOn: a.dueOn ?? "", to: a.to };
      if (a.extra) p.uw.extraLink = link; else p.link = link;
      return done(line([url ? `${a.extra ? "Extra premium" : "Payment"} link added` : `${p.insurer} sends the payment link itself`, a.to && `client told at ${a.to}`, a.dueOn && `pay by ${dmy(a.dueOn)}`]));
    }
    case "paid": {
      need(a.amount > 0, "Enter the amount.", 400);
      need(a.on <= c.today, "The payment date is in the future.", 400);
      const paid: Paid = { on: a.on, amount: a.amount, mode: a.mode, ref: a.ref?.trim() ?? "", files: a.files, at: now };
      if (a.extra) {
        need(p.uw.status === "conditions" && p.uw.extra, "No extra premium was asked for.");
        need(p.uw.agreedAt, "The client has not accepted the terms yet.");
        need(!p.uw.extraPaid, "The extra premium is already recorded.");
        p.uw.extraPaid = paid;
      } else {
        live(); settled();
        need(!isPaid(p, f), "The payment is already recorded.");
        p.paid = paid;
      }
      return done(line([`${a.extra ? "Extra premium" : "Payment"} ${formatMoney(a.amount)} on ${dmy(a.on)}`, label(PAY_MODES, a.mode), paid.ref]));
    }
    case "medical":
      live();
      if (!a.need) {
        need(p.medical.status !== "done", "The medical is already done.");
        p.medical = { ...p.medical, need: false, at: now };
        return done("No medical needed");
      }
      need(a.status !== "scheduled" || a.on, "Pick the date.", 400);
      need(a.status !== "done" || !a.on || a.on <= c.today, "The medical date is in the future.", 400);
      p.medical = { need: true, status: a.status, on: a.on ?? "", note, files: [...p.medical.files, ...a.files], at: now };
      return done(line([`Medical: ${label(MEDICAL_STATUS, a.status).toLowerCase()}`, a.on && dmy(a.on), note]));
    case "underwriting": {
      settled(); live();
      const extra = a.status === "conditions" ? a.extra ?? null : null;
      need(a.status !== "query" || note, "Write what the insurer asked for.", 400);
      need(a.status !== "conditions" || note || extra, "Write the conditions, or the extra premium.", 400);
      need(a.status !== "rejected" || note, "Write why the insurer declined.", 400);
      need(!a.again || a.again > c.today, "Pick a later date to submit again.", 400);
      const back = cameBack(p);
      need(!back || a.status === "postponed" || a.status === "rejected", "The premium came back. Record that it was submitted again first.");
      p.uw = { need: true, status: a.status, note, at: now, extra, again: a.status === "postponed" ? a.again ?? "" : "" };
      // Said again, or decided after all: a refund still on its way is as they say now.
      p.refunds = p.refunds.filter((r) => !(r.postponed && !r.on && r.insurer === p.insurer));
      if (a.status === "postponed" && !back && (a.refund ?? 0) > 0 && isPaid(p, f)) p.refunds.push({ insurer: p.insurer, amount: a.refund!, at: now, postponed: true });
      if (a.status === "rejected") {
        p.rejections.push({ insurer: p.insurer, reason: note, at: now });
        const owed = back ? 0 : a.refund ?? p.paid?.amount ?? 0;
        if (owed > 0 && isPaid(p, f)) p.refunds.push({ insurer: p.insurer, amount: owed, at: now });
      }
      return done(line([`${p.insurer}: ${label(UW_STATUS, a.status).toLowerCase()}`, note, extra ? `extra premium ${formatMoney(extra)}` : null, p.uw.again && `submit again on ${dmy(p.uw.again)}`]));
    }
    case "uw_off":
      need(!p.uw.status || p.uw.status === "with", "The insurer has already answered.");
      p.uw = { need: false, status: "", note: "", at: now, extra: null, again: "" };
      return done("No underwriting needed");
    case "agreed":
      need(p.uw.status === "conditions" && !p.uw.agreedAt, "There are no terms to accept.");
      p.uw.agreedAt = now;
      return done("Client accepted the insurer's terms");
    case "answered":
      need(p.uw.status === "query", "There is no query to answer.");
      p.uw = { ...p.uw, status: "with", at: now };
      return done(line(["Query answered to the insurer", note]));
    case "resubmit": {
      need(p.uw.status === "postponed", "It is not postponed.");
      const back = cameBack(p);
      p.uw = { ...p.uw, status: "with", note: "", at: now, again: "" };
      // What never came back stays with the insurer; what did is paid again.
      p.refunds = p.refunds.filter((r) => !(r.postponed && !r.on && r.insurer === p.insurer));
      if (back) { back.again = true; delete p.paid; delete p.link; }
      return done(line([`Submitted again to ${p.insurer}`, back && "the premium is to be paid again"]));
    }
    case "refunded": {
      const r = p.refunds[a.index];
      need(r && !r.on, "There is no refund to record.");
      need(a.amount > 0, "Enter the amount.", 400);
      need(a.on <= c.today, "The refund date is in the future.", 400);
      p.refunds[a.index] = { ...r, amount: a.amount, on: a.on, ref: a.ref?.trim() ?? "" };
      return done(line([`Refund ${formatMoney(a.amount)} from ${r.insurer} on ${dmy(a.on)}`, a.ref?.trim()]));
    }
    case "undo_decline": {
      need(p.uw.status === "rejected", "It is not declined.");
      const refund = p.refunds.findIndex((r) => r.insurer === p.insurer && r.at === p.uw.at);
      need(refund < 0 || !p.refunds[refund].on, "The refund is already recorded.");
      if (refund >= 0) p.refunds.splice(refund, 1);
      p.rejections.pop();
      p.uw = { need: true, status: "with", note: "", at: now, extra: null, again: "" };
      return done(`Declined was a mistake: with ${p.insurer} again`);
    }
    case "another_insurer": {
      need(p.uw.status === "rejected", "Only after the insurer has declined.");
      need(!declinedBefore(p, a.insurer), `${a.insurer} has already declined this client.`);
      const next = { ...fresh(a.insurer, c.policyType, now), rejections: p.rejections, refunds: p.refunds, log: p.log };
      return { process: next, log: `Started again with ${a.insurer}` };
    }
    case "policy":
      live(); settled(); money();
      need(p.uw.status !== "conditions" || p.uw.agreedAt, "The client has not accepted the insurer's terms yet.");
      need(p.uw.status !== "conditions" || !p.uw.extra || p.uw.extraPaid, "Record the extra premium first.");
      need(p.uw.status !== "postponed", "It is postponed. Record that it was submitted again first.");
      // The policy is out, so what the insurer was still deciding is decided.
      if (p.medical.need && p.medical.status !== "done") p.medical = { ...p.medical, need: false };
      if (p.uw.need && p.uw.status !== "conditions") p.uw = { ...p.uw, status: "accepted", at: p.uw.status === "accepted" ? p.uw.at : now };
      p.policy = { id: a.id, no: a.no, file: a.file, at: now };
      return done(`Policy ${a.no} issued`);
    case "policy_sent":
      need(p.policy, "Upload the policy first.");
      p.policy = { ...p.policy!, mailedAt: now };
      return done(a.to ? `Policy sent to the client (${a.to})` : "Policy given to the client outside the CRM");
  }
}
export const declinedBefore = (p: Pick<Process, "rejections">, insurer: string): boolean =>
  p.rejections.some((r) => r.insurer.trim().toLowerCase() === insurer.trim().toLowerCase());
export const withLog = (p: Process, l: LogLine): Process => ({ ...p, log: [...p.log, l].slice(-LOG_MAX) });

/** Every document this process holds. */
export const filesOf = (p: Process): Array<FileRef & { what: string }> => [
  ...p.proposals.map((x) => ({ ...x.file, what: `Proposal version ${x.v}` })),
  ...(p.paid?.files ?? []).map((x) => ({ ...x, what: "Payment proof" })),
  ...(p.uw.extraPaid?.files ?? []).map((x) => ({ ...x, what: "Extra premium proof" })),
  ...p.medical.files.map((x) => ({ ...x, what: "Medical report" })),
  ...(p.policy ? [{ ...p.policy.file, what: "Policy" }] : []),
];

// ── The trip, for travel cover ───────────────────────────────────────────

/** `renews` is false for a cover that ends with the trip. */
export type Trip = { from: string; to: string; where: string; renews: boolean };
export const TRIP_ENDS_COVER = "Single Trip";
/** An annual multi-trip or a student cover is renewed; any other trip is a single one. */
export function tripKind(answers: Record<string, unknown> | null, details: Record<string, unknown> | null): string {
  if (answers?.multi_trip === "Yes") return "Annual Multi-Trip";
  const asked = String(details?.trip ?? "");
  return asked || (answers?.purpose === "Study" || details?.purpose === "Study" ? "Student Travel" : TRIP_ENDS_COVER);
}
const isDay = (v: unknown): v is string => typeof v === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v);
/** From the client's form, else from the request for quotes. */
export function tripOf(policyType: string, answers: Record<string, unknown> | null, details: Record<string, unknown> | null): Trip | null {
  if (policyType !== "travel") return null;
  const a = answers ?? {}, d = details ?? {}, pick = (...v: unknown[]) => v.find(isDay) ?? "";
  const from = pick(a.depart, d.depart_date), to = pick(a.return, d.return_date);
  const where = [a.destination, d.destination].map((x) => String(x ?? "").trim()).find(Boolean) ?? "";
  return from || to || where ? { from, to, where, renews: tripKind(answers, details) !== TRIP_ENDS_COVER } : null;
}
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);

// ── Reminders ────────────────────────────────────────────────────────────

/** Days of silence before the owner is reminded, by whom it waits for. */
const WAIT_DAYS: Record<string, number> = { request: 1, proposal: 2, payment: 2, medical: 3, underwriting: 3, policy: 3 };
export type Reminder = { key: string; stamp: string; title: string };
/** Said once each: `stamp` is what it was about, so a new wait is told again. */
export function remindersOf(p: Process, f: Facts, today: string, trip: Trip | null): Reminder[] {
  const n = nextOf(p, f), out: Reminder[] = [], dayOf = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 10);
  if (!n.step) return dueRefundReminders(p, today, dayOf);
  if (p.uw.status === "postponed") {
    if (p.uw.again && p.uw.again <= today) out.push({ key: "again", stamp: p.uw.again, title: `Time to submit again to ${p.insurer}` });
  } else if (p.medical.status === "scheduled" && n.step === "medical" && p.medical.on) {
    if (p.medical.on < today) out.push({ key: "medical", stamp: p.medical.on, title: `Medical was on ${dmy(p.medical.on)}. Is it done?` });
  } else if (n.since && daysBetween(dayOf(n.since), today) >= WAIT_DAYS[n.step]) {
    out.push({ key: `wait_${n.step}`, stamp: n.since, title: n.on === "us" ? n.text : `${n.text}: ${daysBetween(dayOf(n.since), today)} days` });
  }
  if (trip?.from && !p.policy && !f.policyDone) {
    const left = daysBetween(today, trip.from);
    if (left <= 3) out.push({ key: "trip", stamp: trip.from, title: left < 0 ? `Travel began ${dmy(trip.from)} and the policy is not issued` : `Travel starts ${dmy(trip.from)} and the policy is not issued` });
  }
  return [...out, ...dueRefundReminders(p, today, dayOf)];
}
const dueRefundReminders = (p: Process, today: string, dayOf: (iso: string) => string): Reminder[] =>
  dueRefunds(p).filter((r) => daysBetween(dayOf(r.at), today) >= 3).map((r) => ({ key: `refund_${r.insurer}`, stamp: r.at, title: `Refund ${formatMoney(r.amount)} from ${r.insurer} is still due` }));

/** Days a client has the form before its owner is reminded; once for each time it is sent. */
const FORM_DAYS = 3;
const formWaited = (since: string, today: string) => daysBetween(new Date(Date.parse(since) + 330 * 60_000).toISOString().slice(0, 10), today);
/** The client's own reminder, when the owner has switched it on: once for a form, three days after it was last sent, while its link still works. */
export function clientReminderDue(form: { status: string; sentAt: string | null; remindedAt: string | null; expiresAt: string } | null, since: string | null, now: Date, today: string): boolean {
  return !!form && !!since && ["sent", "opened"].includes(form.status) && !form.remindedAt && !!form.sentAt && form.sentAt >= since
    && form.expiresAt > now.toISOString() && formWaited(form.sentAt, today) >= FORM_DAYS;
}
export function formReminder(form: { status: string; since: string } | null, today: string): Reminder | null {
  if (!form || !["ready", "sent", "opened"].includes(form.status)) return null;
  const days = formWaited(form.since, today);
  return days >= FORM_DAYS ? { key: "form", stamp: form.since, title: form.status === "ready" ? `The client's form was not sent: ${days} days` : `Client has not filled the form: ${days} days` } : null;
}

// ── Quotation versions ───────────────────────────────────────────────────

export type VersionRow = { version: number; status: "superseded" | "rejected"; reason: string | null; sharedOn: string | null; validTill: string | null; at: string; quotes: Array<{ insurer: string; plan: string | null; premium: number | null; sumInsured: number | null; recommended: boolean }> };
/** The version now in hand, and why the client turned it down, if they did. */
export function currentVersion(rows: readonly Pick<VersionRow, "version" | "status" | "reason">[]): { version: number; rejected: string | null } {
  const down = rows.find((r) => r.status === "rejected");
  return { version: down?.version ?? Math.max(0, ...rows.map((r) => r.version)) + 1, rejected: down ? down.reason ?? "" : null };
}
/** How long a reopened or revised quotation stands. */
export const VALID_DAYS = 7;
export const REJECT_REASONS = ["Premium too high", "Chose another insurer or agent", "Cover does not suit", "Not needed now", "No reply from the client", "Other"];
