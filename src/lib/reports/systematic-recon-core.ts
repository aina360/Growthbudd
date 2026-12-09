/**
 * SIP / STP / SWP reconciliation — the pure part (Investment Options,
 * 2026-12-07). Replaces the team's monthly "COMPARE SIP", "COMPARE STP" and
 * "SWP" sheets: every systematic plan, last month against this month, folio by
 * folio, from the registrar's ledger, with the reason for any difference
 * worked out instead of typed.
 *
 * No database here; `systematic-recon.ts` loads, this decides, and the tests
 * pin it (tests/systematic-recon.test.ts).
 *
 * How an instalment is counted (lib/rta/process.ts, the 29 Oct 2026 audit):
 *  - a processed / successful row is an instalment;
 *  - a reversal is stored `cancelled` with reason_code REVERSAL, and the row it
 *    reversed, when found, `cancelled` with REVERSED. Counting the REVERSED
 *    originals in and every REVERSAL out gives the right net whether or not
 *    the pair was found;
 *  - a rejected / failed row is a bounce, as is a sip_rejections row.
 */
/** The same normalisation as lib/finance/scheme-match normSchemeName, kept here so this file stays free of database code (the table imports it). */
const normSchemeName = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();

export type ReconKind = "SIP" | "STP" | "SWP";
export const RECON_KINDS: readonly ReconKind[] = ["SIP", "STP", "SWP"];

/**
 * One ledger row in the two months. `type` is the registrar's type as the
 * import stored it — which is not always the plan's kind: some files book a
 * SIP instalment as a plain purchase, and CAMS books the IN leg of an STP as a
 * SIP. `classify` sorts that out.
 */
export type ReconTxn = {
  investorId: string;
  folio: string | null;
  scheme: string;
  type: "sip" | "stp" | "swp" | "purchase" | "stop";
  direction: "in" | "out";
  /** YYYY-MM-DD */
  date: string;
  month: "prev" | "cur";
  amount: number;
  /** instalment · reversal (REVERSAL) · bounce (rejected / failed) · pending · stop (sip_stop / sip_pause). */
  role: "instalment" | "reversal" | "bounce" | "pending" | "stop";
  reason: string | null;
  feed: string | null;
};

/** A registration in the SIP book. */
export type ReconPlan = {
  investorId: string;
  folio: string | null;
  scheme: string;
  amount: number;
  frequency: string;
  startDate: string | null;
  endDate: string | null;
  status: string;
};

/** A bounced debit from the SIP rejection register. */
export type ReconBounce = {
  investorId: string;
  folio: string | null;
  scheme: string | null;
  month: "prev" | "cur";
  amount: number;
  reason: string | null;
};

export type ReconReason =
  | "same" | "new" | "resumed" | "bounced" | "stopped" | "completed" | "not_due"
  | "instalments" | "amount_changed" | "pending" | "missing" | "no_record" | "no_file";

export const REASON_LABEL: Record<ReconReason, string> = {
  same: "OK",
  new: "New",
  resumed: "Resumed",
  bounced: "Bounced",
  stopped: "Stopped",
  completed: "Completed",
  not_due: "Not due this month",
  instalments: "Number of instalments",
  amount_changed: "Amount changed",
  pending: "At the registrar",
  missing: "No instalment recorded",
  no_record: "No record in either month",
  no_file: "Registrar file missing",
};

/** Reasons the team does not need to look at. */
export const QUIET_REASONS: ReadonlySet<ReconReason> = new Set(["same", "not_due"]);

export type ReconRow = {
  key: string;
  kind: ReconKind;
  investorId: string;
  folio: string | null;
  scheme: string;
  prev: number;
  cur: number;
  diff: number;
  prevCount: number;
  curCount: number;
  frequency: string | null;
  reason: ReconReason;
  /** The sentence shown in the Reason column. */
  detail: string;
  feed: string | null;
  /** STP: the scheme the money leaves (from the paired OUT leg). */
  source: string | null;
  /** Purchases in this folio and scheme this month that were not the instalment. */
  extraPurchase: number;
};

const LESS_THAN_MONTHLY = new Set(["quarterly", "half_yearly", "yearly"]);
const MORE_THAN_MONTHLY = new Set(["weekly", "fortnightly", "daily"]);

export const normFolio = (f: string | null | undefined) => (f ?? "").replace(/[^0-9a-z]/gi, "").toUpperCase();

/** investor · folio · scheme — the row a sheet line is. */
export function reconKey(kind: ReconKind, investorId: string, folio: string | null, scheme: string): string {
  return `${kind}|${investorId}|${normFolio(folio)}|${normSchemeName(scheme)}`;
}

const money = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

/** A bounce reason the team recognises ("Insufficient balance", "Account blocked"…). */
export function bounceText(reason: string | null | undefined): string {
  const r = (reason ?? "").trim();
  if (!r) return "Bounced";
  if (/insuff|fund|balance/i.test(r)) return "Bounced — insufficient balance";
  if (/block|frozen|freez|dormant|closed/i.test(r)) return "Bounced — account blocked or closed";
  if (/mandate|umrn|nach|not regis|document|signature/i.test(r)) return "Bounced — mandate / documents";
  if (/revers/i.test(r)) return "Reversed by the registrar";
  return `Bounced — ${r}`;
}

type Acc = {
  kind: ReconKind; investorId: string; folio: string | null; scheme: string; feed: string | null;
  prev: number; cur: number; prevCount: number; curCount: number;
  bounceCur: string | null; bouncePrev: boolean; pendingCur: number; stopCur: boolean;
  source: string | null; extraPurchase: number;
};

const dayGap = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

/**
 * Give every row its plan kind (or none):
 *  - an STP / SWP row is that;
 *  - a SIP or purchase IN row paired with an STP OUT row of the same client and
 *    folio, up to a week before it, for the same amount, is the STP's IN leg;
 *  - a SIP row is a SIP;
 *  - a purchase in a folio and scheme that has a SIP counts as the instalment
 *    when it is the SIP's amount (some files book instalments as purchases);
 *    any other purchase there is an additional purchase, shown, not counted.
 * Exported for the tests.
 */
export function classify(txns: ReconTxn[], plans: ReconPlan[]): Array<{ t: ReconTxn; kind: ReconKind | "extra" | null; source: string | null }> {
  const outs = txns.filter((t) => t.type === "stp" && t.direction === "out" && t.role !== "stop");
  const used = new Set<ReconTxn>();
  // CAMS posts the IN leg up to a week after the OUT leg (Meeta Doshi's ICICI
  // STP: out 16 Oct, in 21 Oct), a few rupees short of it after stamp duty.
  // The nearest OUT on or before the IN date wins.
  const pairOut = (t: ReconTxn) => {
    let hit: ReconTxn | null = null;
    for (const o of outs) {
      if (used.has(o) || o.investorId !== t.investorId || normFolio(o.folio) !== normFolio(t.folio) || o.role !== t.role) continue;
      if (Math.abs(o.amount - t.amount) > Math.max(2, t.amount * 0.001)) continue;
      if (o.date > t.date ? dayGap(o.date, t.date) > 1 : dayGap(o.date, t.date) > 7) continue;
      if (!hit || dayGap(o.date, t.date) < dayGap(hit.date, t.date)) hit = o;
    }
    if (hit) used.add(hit);
    return hit;
  };

  // SIP amounts per folio + scheme: the registration's, then the SIP rows'.
  const sipAmounts = new Map<string, Set<number>>();
  const addAmt = (k: string, n: number) => {
    if (!(n > 0)) return;
    const s = sipAmounts.get(k) ?? new Set<number>();
    s.add(Math.round(n));
    sipAmounts.set(k, s);
  };
  for (const p of plans) addAmt(reconKey("SIP", p.investorId, p.folio, p.scheme), p.amount);

  const first = txns.map((t) => {
    if (t.type === "stop") return { t, kind: "SIP" as ReconKind | "extra" | null, source: null };
    if (t.type === "swp") return { t, kind: (t.direction === "out" ? "SWP" : null) as ReconKind | "extra" | null, source: null };
    if (t.type === "stp") {
      if (t.direction === "out") return { t, kind: null, source: null };
      const o = pairOut(t);
      return { t, kind: "STP" as ReconKind | "extra" | null, source: o?.scheme ?? null };
    }
    if (t.direction !== "in") return { t, kind: null, source: null };
    const o = pairOut(t);
    if (o) return { t, kind: "STP" as ReconKind | "extra" | null, source: o.scheme };
    if (t.type === "sip") {
      if (t.role === "instalment") addAmt(reconKey("SIP", t.investorId, t.folio, t.scheme), t.amount);
      return { t, kind: "SIP" as ReconKind | "extra" | null, source: null };
    }
    return { t, kind: undefined as unknown as ReconKind | "extra" | null, source: null };
  });
  return first.map((x) => {
    if (x.kind !== undefined) return x;
    const amts = sipAmounts.get(reconKey("SIP", x.t.investorId, x.t.folio, x.t.scheme));
    if (!amts) return { ...x, kind: null };
    const isInstalment = [...amts].some((a) => Math.abs(a - x.t.amount) <= 1);
    return { ...x, kind: isInstalment ? "SIP" : "extra" };
  });
}

export type ReconInput = {
  txns: ReconTxn[];
  plans: ReconPlan[];
  bounces: ReconBounce[];
  /** Keys (reconKey) with an instalment BEFORE the previous month. */
  seenBefore: ReadonlySet<string>;
  /**
   * Registrars whose transaction file is missing for a month (feed → which
   * months). A row from that registrar that changes into or out of the missing
   * month is "Registrar file missing", not new / missing.
   */
  missingFiles?: Record<string, { prev: boolean; cur: boolean }>;
  /** First and last day of the current month (YYYY-MM-DD). */
  curFrom: string;
  curTo: string;
  prevFrom: string;
};

/** Pure: every row, with its reason. */
export function reconcile(input: ReconInput): ReconRow[] {
  const acc = new Map<string, Acc>();
  const get = (kind: ReconKind, investorId: string, folio: string | null, scheme: string, feed: string | null) => {
    const k = reconKey(kind, investorId, folio, scheme);
    let a = acc.get(k);
    if (!a) {
      a = {
        kind, investorId, folio, scheme, feed, prev: 0, cur: 0, prevCount: 0, curCount: 0,
        bounceCur: null, bouncePrev: false, pendingCur: 0, stopCur: false, source: null, extraPurchase: 0,
      };
      acc.set(k, a);
    }
    if (!a.feed && feed) a.feed = feed;
    return [k, a] as const;
  };

  const extras: ReconTxn[] = [];
  for (const { t, kind, source } of classify(input.txns, input.plans)) {
    if (kind === "extra") { extras.push(t); continue; }
    if (!kind) continue;
    const [, a] = get(kind, t.investorId, t.folio, t.scheme, t.feed);
    if (source && !a.source) a.source = source;
    const sign = t.role === "instalment" ? 1 : t.role === "reversal" ? -1 : 0;
    if (sign) {
      if (t.month === "cur") { a.cur += sign * t.amount; a.curCount += sign; }
      else { a.prev += sign * t.amount; a.prevCount += sign; }
    }
    if (t.role === "reversal" || t.role === "bounce") {
      if (t.month === "cur") a.bounceCur = a.bounceCur ?? (t.role === "reversal" ? (t.reason && !/^reversal of/i.test(t.reason) ? t.reason : "reversal") : t.reason ?? "");
      else a.bouncePrev = true;
    }
    if (t.role === "pending" && t.month === "cur") a.pendingCur += t.amount;
    if (t.role === "stop" && t.month === "cur") a.stopCur = true;
  }

  // An additional purchase shows on the SIP row it sits beside, this month only.
  for (const t of extras) {
    if (t.month !== "cur") continue;
    const a = acc.get(reconKey("SIP", t.investorId, t.folio, t.scheme));
    if (a) a.extraPurchase += t.role === "instalment" ? t.amount : t.role === "reversal" ? -t.amount : 0;
  }

  // Bounces from the rejection register land on the SIP row of the same scheme.
  for (const b of input.bounces) {
    if (!b.scheme) continue;
    const k = reconKey("SIP", b.investorId, b.folio, b.scheme);
    const a = acc.get(k);
    if (!a) continue;
    if (b.month === "cur") a.bounceCur = a.bounceCur && a.bounceCur !== "reversal" ? a.bounceCur : (b.reason ?? "");
    else a.bouncePrev = true;
  }

  // Plans in the SIP book: frequency and end date for the rows we have, and a
  // "no record" row for a live registration the ledger never mentions.
  const planOf = new Map<string, ReconPlan>();
  for (const p of input.plans) {
    const k = reconKey("SIP", p.investorId, p.folio, p.scheme);
    const prior = planOf.get(k);
    // Prefer the live registration when a folio has several.
    if (!prior || (prior.status !== "active" && p.status === "active")) planOf.set(k, p);
  }
  for (const [k, p] of planOf) {
    if (acc.has(k)) continue;
    const live = (p.status === "active" || p.status === "paused")
      && (!p.startDate || p.startDate <= input.curTo)
      && (!p.endDate || p.endDate >= input.prevFrom);
    if (!live) continue;
    get("SIP", p.investorId, p.folio, p.scheme, null);
  }

  const out: ReconRow[] = [];
  for (const [k, a] of acc) {
    const plan = a.kind === "SIP" ? planOf.get(k) : undefined;
    const prev = Math.max(0, round2(a.prev));
    const cur = Math.max(0, round2(a.cur));
    const prevCount = Math.max(0, a.prevCount);
    const curCount = Math.max(0, a.curCount);
    const freq = plan?.frequency ?? null;
    const { reason, detail } = decide(a, plan, { prev, cur, prevCount, curCount }, input, k);
    out.push({
      key: k, kind: a.kind, investorId: a.investorId, folio: a.folio, scheme: a.scheme,
      prev, cur, diff: round2(cur - prev), prevCount, curCount, frequency: freq, reason, detail, feed: a.feed,
      source: a.source, extraPurchase: Math.max(0, round2(a.extraPurchase)),
    });
  }
  return out;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function decide(
  a: Acc,
  plan: ReconPlan | undefined,
  n: { prev: number; cur: number; prevCount: number; curCount: number },
  input: ReconInput,
  key: string,
): { reason: ReconReason; detail: string } {
  const noun = a.kind;
  const freq = plan?.frequency ?? null;
  const ended = !!plan && (plan.status === "stopped" || plan.status === "completed" || plan.status === "expired" || plan.status === "rejected"
    || (!!plan.endDate && plan.endDate < input.curFrom));

  if (n.prev === 0 && n.cur === 0) {
    if (a.stopCur || ended) return { reason: "stopped", detail: `${noun} stopped` };
    if (a.bounceCur !== null) return { reason: "bounced", detail: bounceText(a.bounceCur === "reversal" ? "reversal" : a.bounceCur) };
    if (a.pendingCur > 0) return { reason: "pending", detail: `${money(a.pendingCur)} at the registrar, not processed yet` };
    if (freq && LESS_THAN_MONTHLY.has(freq)) return { reason: "not_due", detail: `${label(freq)} ${noun} — not due in either month` };
    return { reason: "no_record", detail: `In the SIP book, but the registrar's files have no instalment in either month` };
  }

  const gap = a.feed ? input.missingFiles?.[a.feed] : undefined;
  const FEED = a.feed === "kfintech" ? "KFintech" : a.feed === "cams" ? "CAMS" : "registrar";
  if (gap?.prev && n.prev === 0 && n.cur > 0) {
    return { reason: "no_file", detail: `No ${FEED} transactions for last month in the CRM — import that month's file` };
  }
  if (gap?.cur && n.cur === 0 && n.prev > 0) {
    return { reason: "no_file", detail: `No ${FEED} transactions for this month in the CRM — import this month's file` };
  }

  if (Math.abs(n.cur - n.prev) < 1) {
    return a.bounceCur !== null
      ? { reason: "same", detail: `OK — an instalment bounced and was made up` }
      : { reason: "same", detail: "OK" };
  }

  // Fell (to zero or below last month)
  if (n.cur < n.prev) {
    if (a.bounceCur !== null) return { reason: "bounced", detail: bounceText(a.bounceCur === "reversal" ? "reversal" : a.bounceCur) };
    if (a.pendingCur > 0) return { reason: "pending", detail: `${money(a.pendingCur)} at the registrar, not processed yet` };
    if (n.cur === 0) {
      if (a.stopCur) return { reason: "stopped", detail: `${noun} stopped (registrar)` };
      if (ended) return a.kind === "STP" || plan?.status === "completed"
        ? { reason: "completed", detail: `${noun} completed${plan?.endDate ? ` — ended ${plan.endDate}` : ""}` }
        : { reason: "stopped", detail: `${noun} stopped${plan?.endDate ? ` — ended ${plan.endDate}` : ""}` };
      if (freq && LESS_THAN_MONTHLY.has(freq)) return { reason: "not_due", detail: `${label(freq)} ${noun} — not due this month` };
      return {
        reason: "missing",
        detail: `No ${noun} instalment this month — stopped, moved to another ARN, or a registrar file not yet imported`,
      };
    }
  }

  // Rose from nothing
  if (n.prev === 0) {
    if (a.bouncePrev) return { reason: "resumed", detail: `Last month bounced; ${noun} came through this month` };
    if (freq && LESS_THAN_MONTHLY.has(freq)) return { reason: "not_due", detail: `${label(freq)} ${noun} — due this month` };
    if (!input.seenBefore.has(key)) return { reason: "new", detail: `New ${noun} — first instalment this month` };
    return { reason: "resumed", detail: `${noun} instalment again after a gap` };
  }

  // Both months have money, different totals
  if (n.prevCount !== n.curCount) {
    const why = freq && MORE_THAN_MONTHLY.has(freq) ? `${label(freq)} ${noun}: ` : "";
    return {
      reason: "instalments",
      detail: `${why}${n.curCount} instalment${n.curCount === 1 ? "" : "s"} this month against ${n.prevCount} last month`,
    };
  }
  return { reason: "amount_changed", detail: `Instalment changed from ${money(n.prev / Math.max(1, n.prevCount))} to ${money(n.cur / Math.max(1, n.curCount))}` };
}

const label = (f: string) => f.replace(/_/g, "-").replace(/^./, (c) => c.toUpperCase());

/** Sort: rows needing a look first (biggest drop first), then the quiet ones by client. */
export function sortRows<T extends ReconRow & { clientName: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const qa = QUIET_REASONS.has(a.reason) ? 1 : 0;
    const qb = QUIET_REASONS.has(b.reason) ? 1 : 0;
    if (qa !== qb) return qa - qb;
    if (!qa && a.diff !== b.diff) return a.diff - b.diff;
    return a.clientName.localeCompare(b.clientName) || a.scheme.localeCompare(b.scheme);
  });
}

/** The actions the team records against a row (the sheets' ACTIONS column). */
export const RECON_ACTIONS = [
  { value: "add_purchase_done", label: "Add purchase done" },
  { value: "no_add_purchase", label: "No add purchase to be done" },
  { value: "client_called", label: "Client called" },
  { value: "no_response", label: "Called — no response" },
  { value: "stop_confirmed", label: "Stop confirmed with client" },
  { value: "documents_pending", label: "Documents pending" },
  { value: "balance_to_be_done", label: "Balance to be done" },
  { value: "other", label: "Other" },
] as const;
export type ReconAction = (typeof RECON_ACTIONS)[number]["value"];
export const RECON_ACTION_VALUES = RECON_ACTIONS.map((a) => a.value) as [ReconAction, ...ReconAction[]];
export const actionLabel = (v: string | null | undefined) => RECON_ACTIONS.find((a) => a.value === v)?.label ?? "";
