/**
 * Where one NSE order stands, in plain words — pure, safe in the browser.
 *
 * One reading of an order for the client page, the NSE Orders page and the
 * client's own login: the steps it goes through, which are done (and when),
 * who has to act next, and the one thing to do about it. Built from the
 * order row and NSE's ORDER_LIFECYCLE row kept on it.
 */

export type LifecycleHolder = { name: string; status: string | null; at: string | null };
export type NseLifecycle = {
  holders: LifecycleHolder[];
  payment: { status: string | null; mode: string | null; at: string | null };
  reconciled: { status: string | null; at: string | null };
  refund: { status: string | null; amount: number | null; on: string | null } | null;
  orderStatus: string | null;
  remark: string | null;
  readAt: string;
};

export type JourneyOrder = {
  kind: string;
  status: string;
  exchangeRef: string | null;
  exchangeStatus?: string | null;
  exchangeRemark?: string | null;
  error?: string | null;
  paymentStatus?: string | null;
  paymentMode?: string | null;
  paymentLink?: string | null;
  paymentRemark?: string | null;
  allottedUnits?: string | number | null;
  allottedOn?: string | null;
  payoutOn?: string | null;
  payoutAmount?: string | number | null;
  instalmentsPaid?: number | null;
  installments?: number | null;
  nextDueDate?: string | null;
  pausedFrom?: string | null;
  placedAt?: string | Date | null;
  createdAt?: string | Date | null;
  lifecycle?: NseLifecycle | null;
};

export type StepState = "done" | "now" | "todo" | "failed" | "skipped";
export type JourneyStep = { key: "sent" | "authorise" | "pay" | "process" | "finish"; label: string; state: StepState; note: string | null };
/** The one thing to do next. */
export type JourneyAction = "pay" | "share_link" | "check" | "check_payment" | "none";
export type Journey = {
  steps: JourneyStep[];
  /** A few words for a badge. */
  label: string;
  tone: "neutral" | "info" | "success" | "warning" | "danger";
  /** Who has to act: the firm, the client, NSE / the fund house, or nobody. */
  waitingOn: "firm" | "client" | "nse" | null;
  /** One sentence. */
  hint: string | null;
  action: JourneyAction;
  /** Nothing more will happen to it. */
  closed: boolean;
};

const s = (v: unknown): string => (v == null ? "" : String(v).trim());
const OK = /^(SUCCESS|AUTHORI[SZ]ED?|DONE|Y|YES|COMPLETED|VERIFIED|CAPTURED|PAID)$/i;
const NO = /REJECT|FAIL|EXPIRED|DECLIN/i;

/** An ORDER_LIFECYCLE row → what the order keeps. Account numbers are left out. */
export function readLifecycle(row: Record<string, unknown>, readAt: string): NseLifecycle {
  const g = (k: string) => {
    const t = s(row[k] ?? row[`${k} `] ?? row[` ${k}`]);
    return t === "-" ? "" : t;
  };
  const holders: LifecycleHolder[] = [];
  for (const who of ["primary", "second", "third"]) {
    const name = g(`${who}_holder_name`);
    const status = g(`${who}_holder_authentication_status`);
    const at = g(`${who}_holder_authentication_datetime`);
    if (name || status) holders.push({ name, status: status || null, at: at || null });
  }
  const amount = Number(g("refund_amount").replace(/,/g, ""));
  const refunded = g("refund_status") || g("refund_date") || g("refund_amount");
  return {
    holders,
    payment: { status: g("payment_status") || null, mode: g("mode_of_payment") || null, at: g("payment_datetime") || null },
    reconciled: { status: g("reconciliation_status") || null, at: g("reconciliation_datetime") || null },
    refund: refunded ? { status: g("refund_status") || null, amount: Number.isFinite(amount) && amount > 0 ? amount : null, on: g("refund_date") || null } : null,
    orderStatus: g("order_status") || null,
    remark: g("order_remark") || null,
    readAt,
  };
}

/** Every holder's authorisation: done / failed / waiting / null when NSE has not said. */
export function authState(l: NseLifecycle | null | undefined): { state: "done" | "failed" | "waiting" | null; pending: string[]; at: string | null } {
  const hs = (l?.holders ?? []).filter((h) => h.name || h.status);
  if (!hs.length || hs.every((h) => !h.status)) return { state: null, pending: [], at: null };
  if (hs.some((h) => h.status && NO.test(h.status))) return { state: "failed", pending: [], at: null };
  const pending = hs.filter((h) => !h.status || !OK.test(h.status)).map((h) => h.name).filter(Boolean);
  if (pending.length || hs.some((h) => !h.status || !OK.test(h.status))) return { state: "waiting", pending, at: null };
  return { state: "done", pending: [], at: hs[hs.length - 1].at };
}

const hoursSince = (d: string | Date | null | undefined, now: Date) => (d ? (now.getTime() - new Date(d).getTime()) / 3600_000 : 0);
const NAMES: Record<string, string> = { purchase: "purchase", redemption: "redemption", switch: "switch", xsip: "SIP", stp: "STP", swp: "SWP" };

export function orderJourney(o: JourneyOrder, now: Date = new Date()): Journey {
  const plan = o.kind === "xsip" || o.kind === "stp" || o.kind === "swp";
  const buy = o.kind === "purchase";
  const what = NAMES[o.kind] ?? "order";
  const auth = authState(o.lifecycle);
  const placed = !!o.exchangeRef && !["rejected", "submitting", "unknown"].includes(o.status);
  const paid = o.paymentStatus === "paid";
  // NSE reports no allotment for a switch: accepted is the last word it gives.
  const proven = plan || o.kind === "switch" ? o.status === "accepted" : buy ? o.allottedUnits != null : !!o.payoutOn;
  // Accepted long ago with no allotment or payout read: over, but say only what is known.
  const old = !proven && o.status === "accepted" && hoursSince(o.placedAt ?? o.createdAt, now) > 15 * 24;
  const finished = proven || old;
  // The exchange moving on proves the step before it.
  const authorised = auth.state === "done" || finished || (o.status === "accepted" && (plan || paid || auth.state === null));

  const steps: JourneyStep[] = [
    { key: "sent", label: "Sent to NSE", state: placed ? "done" : o.status === "rejected" ? "failed" : "now", note: o.exchangeRef ? `No. ${o.exchangeRef}` : null },
    { key: "authorise", label: "Client authorises", state: authorised ? "done" : auth.state === "failed" ? "failed" : placed ? "now" : "todo", note: auth.pending.length ? `Waiting for ${auth.pending.join(", ")}` : auth.at },
  ];
  if (buy) {
    steps.push({
      key: "pay",
      label: "Client pays",
      state: paid || finished ? "done" : o.paymentStatus === "failed" ? "failed" : o.paymentStatus || authorised ? "now" : "todo",
      note: o.paymentMode ?? null,
    });
  }
  if (!plan) {
    const ready = buy ? paid : authorised;
    steps.push({ key: "process", label: "Fund house processes", state: finished ? "done" : ready && placed ? "now" : "todo", note: null });
  }
  steps.push({
    key: "finish",
    label: plan ? (o.kind === "xsip" ? "SIP running" : `${what} running`) : buy ? "Units allotted" : o.kind === "switch" ? "Units switched" : "Money paid out",
    state: finished ? "done" : "todo",
    note: plan ? (o.instalmentsPaid != null ? `${o.instalmentsPaid}${o.installments ? ` of ${o.installments}` : ""} paid` : null) : (o.allottedOn ?? o.payoutOn ?? null),
  });

  const out = (p: Omit<Journey, "steps">): Journey => ({ steps, ...p });
  const stop = () => {
    for (const x of steps) if (x.state === "now" || x.state === "todo") x.state = "skipped";
  };

  if (o.status === "rejected" || o.status === "invalid") {
    if (o.status === "invalid") steps[steps.length - 1].state = "failed";
    stop();
    return out({ label: "Rejected", tone: "danger", waitingOn: null, hint: o.exchangeRemark || o.error || "NSE rejected it.", action: "none", closed: true });
  }
  if (o.status === "cancelled") {
    stop();
    return out({ label: "Cancelled", tone: "neutral", waitingOn: null, hint: o.exchangeRemark || null, action: "none", closed: true });
  }
  if (o.status === "submitting" || o.status === "unknown") {
    return out({ label: o.status === "unknown" ? "Not confirmed" : "Sending", tone: "warning", waitingOn: "nse", hint: "NSE's answer did not arrive. Check the status before placing it again.", action: "check", closed: false });
  }
  if (o.lifecycle?.refund && !finished) {
    const r = o.lifecycle.refund;
    return out({ label: "Refunded", tone: "warning", waitingOn: null, hint: `NSE is returning the money${r.amount ? ` (₹${r.amount.toLocaleString("en-IN")})` : ""}${r.on ? ` — ${r.on}` : ""}.`, action: "none", closed: true });
  }
  if (finished) {
    if (plan && o.pausedFrom) return out({ label: "Paused", tone: "warning", waitingOn: null, hint: "The next two instalments are skipped, then it runs again.", action: "none", closed: false });
    return out({ label: plan ? "Running" : old ? "Accepted" : "Done", tone: "success", waitingOn: null, hint: null, action: "none", closed: !plan });
  }
  if (auth.state === "failed") {
    return out({ label: "Client declined", tone: "danger", waitingOn: "client", hint: "The client's authorisation failed or was declined on NSE. Send the link again or cancel.", action: "share_link", closed: false });
  }
  if (!authorised) {
    const left = 48 - hoursSince(o.placedAt ?? o.createdAt, now);
    const late = left <= 0;
    return out({
      label: buy && !o.paymentStatus ? "Payment not set" : "Client to authorise",
      tone: late ? "danger" : "warning",
      // Until the firm sets the payment there is nothing for the client to do.
      waitingOn: buy && !o.paymentStatus ? "firm" : "client",
      hint: buy && !o.paymentStatus
        ? "Set how the client pays, then send the link: they authorise and pay in one go."
        : late
          ? "Not authorised for over 48 hours — NSE may have closed it. Check the status."
          : `Send NSE's link. ${auth.pending.length ? `Still waiting for ${auth.pending.join(", ")}.` : "NSE keeps it open for 48 hours."}`,
      action: buy && !o.paymentStatus ? "pay" : late ? "check" : "share_link",
      closed: false,
    });
  }
  if (buy && !paid) {
    if (!o.paymentStatus) return out({ label: "Payment not set", tone: "warning", waitingOn: "firm", hint: "Choose how the client pays. NSE cancels an unpaid order after about 5 working days.", action: "pay", closed: false });
    if (o.paymentStatus === "failed") return out({ label: "Payment failed", tone: "danger", waitingOn: "firm", hint: o.paymentRemark || "Set the payment again.", action: "pay", closed: false });
    const link = o.paymentStatus === "requested" && o.paymentLink;
    return out({
      label: "Payment awaited",
      tone: "warning",
      waitingOn: link ? "client" : "nse",
      hint: link ? "The client has the payment link; it works until the next working day." : "NSE is confirming the money.",
      action: link ? "share_link" : "check_payment",
      closed: false,
    });
  }
  return out({
    label: "Processing",
    tone: "info",
    waitingOn: "nse",
    hint: buy ? "Paid. Units are allotted in 1–3 working days." : o.kind === "switch" ? "Authorised. The fund house switches the units in 1–4 working days." : plan ? `Authorised. NSE is registering the ${what}.` : "Authorised. The money reaches the client's bank in 1–4 working days.",
    action: "none",
    closed: false,
  });
}
