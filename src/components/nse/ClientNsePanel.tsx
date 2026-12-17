"use client";

/**
 * "NSE MF Invest" on the client page: the client's NSE UCC, mandates and
 * orders, and — for someone who may act on this client — Register on NSE (a
 * new UCC), New order (buy / redeem / switch / SIP / STP / SWP), Register
 * mandate, Pay, cancel, the client's authorisation link — copied, resent by
 * NSE, or sent by the firm's own email / WhatsApp. Hidden while the firm has not switched NSE orders on and the
 * client has nothing on NSE yet.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRightLeft, Copy, Download, FileUp, IndianRupee, Link2, Mail, MessageCircle, Pause, Play, Plus, RefreshCw, Search, Send, Trash2, TrendingUp, UserPlus, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Field } from "@/components/ui/Field";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { formatDate, formatMoney } from "@/lib/format";
import { UccRegisterDialog } from "./UccRegisterDialog";
import { FormsDialog, OrderProgress, SipChangeDialog, type ProgressOrder } from "./NseOrderExtras";
import { addMonthsIso } from "@/lib/nse/payloads";

type Mandate = {
  id: string;
  mandateId: string | null;
  mandateType: "X" | "E";
  amount: string;
  accountMasked: string | null;
  bankName: string | null;
  ifsc: string | null;
  startDate: string | null;
  endDate: string | null;
  status: "submitting" | "unknown" | "failed" | "pending" | "approved" | "rejected" | "cancelled";
  exchangeStatus: string | null;
  umrn: string | null;
  remark: string | null;
  createdAt: string;
};

type Order = {
  id: string;
  kind: "purchase" | "redemption" | "xsip" | "switch" | "stp" | "swp";
  schemeCode: string | null;
  schemeName: string | null;
  toSchemeName: string | null;
  paymentMode: string | null;
  paymentStatus: "requested" | "pending" | "paid" | "failed" | null;
  paymentRemark: string | null;
  paymentLink: string | null;
  linkSentAt: string | null;
  businessEntryId: string | null;
  buySellType: string | null;
  amount: string | null;
  units: string | null;
  allUnits: boolean;
  folioNo: string | null;
  frequency: string | null;
  startDate: string | null;
  installments: number | null;
  mandateId: string | null;
  exchangeRef: string | null;
  status: "submitting" | "unknown" | "rejected" | "placed" | "accepted" | "invalid" | "cancelled";
  exchangeStatus: string | null;
  exchangeRemark: string | null;
  error: string | null;
  authLink: string | null;
  placedAt: string | null;
  createdAt: string;
  placedByName: string | null;
  placedVia?: string | null;
} & ProgressOrder;

type PanelData = {
  connected: boolean;
  enabled: boolean;
  env: "live" | "uat" | null;
  ucc: string | null;
  pan: string | null;
  canAct: boolean;
  mandates: Mandate[];
  orders: Order[];
  documents: Array<{ id: string; kind: "mandate" | "fatca" | "aof" | "cheque"; reference: string | null; fileName: string; status: "uploaded" | "failed"; remark: string | null; createdAt: string }>;
};

type Bank = { index: number; accountType: string; accountMasked: string; ifsc: string; bankName: string; isDefault: boolean };
type UccMatch = { clientCode: string; name: string; pan: string | null; holding: string | null; taxStatus: string | null; clientType: string | null; banks: Bank[] };
type Scheme = { schemeCode: string; schemeName: string; amcCode: string | null; isin: string | null; minPurchase: string | null; additionalMinPurchase: string | null; maxPurchase: string | null };

const KIND_LABEL: Record<Order["kind"], string> = { purchase: "Buy", redemption: "Redeem", xsip: "SIP", switch: "Switch", stp: "STP", swp: "SWP" };
const isPlan = (k: Order["kind"]) => k === "xsip" || k === "stp" || k === "swp";

function paymentBadge(o: Order) {
  if (o.kind !== "purchase" || !o.paymentStatus) return null;
  const mode = o.paymentMode ? ` · ${o.paymentMode === "NETBANKING" ? "Net banking" : o.paymentMode}` : "";
  switch (o.paymentStatus) {
    case "paid":
      return <Badge tone="success">Paid{mode}</Badge>;
    case "failed":
      return <Badge tone="danger">Payment failed{mode}</Badge>;
    case "requested":
      return <Badge tone="warning">Client to pay{mode}</Badge>;
    default:
      return <Badge tone="info">Payment pending{mode}</Badge>;
  }
}

function orderBadge(o: Order) {
  const sip = isPlan(o.kind);
  switch (o.status) {
    case "placed":
      return <Badge tone="warning">{sip ? "Registered — client to authorise" : o.kind === "purchase" ? "Client to authorise & pay" : "Client to authorise"}</Badge>;
    case "accepted":
      return <Badge tone="success">{sip ? "Active" : "Valid"}</Badge>;
    case "rejected":
      return <Badge tone="danger">Rejected</Badge>;
    case "invalid":
      return <Badge tone="danger">Invalid</Badge>;
    case "cancelled":
      return <Badge tone="neutral">Cancelled</Badge>;
    case "unknown":
      return <Badge tone="info">Checking with NSE</Badge>;
    default:
      return <Badge tone="info">Sending</Badge>;
  }
}

function mandateBadge(m: Mandate) {
  switch (m.status) {
    case "approved":
      return <Badge tone="success">Approved</Badge>;
    case "pending":
      return <Badge tone="warning">{m.mandateType === "E" ? "Client to authorise" : "With the bank"}</Badge>;
    case "failed":
      return <Badge tone="danger">Not registered</Badge>;
    case "rejected":
      return <Badge tone="danger">Rejected</Badge>;
    case "cancelled":
      return <Badge tone="neutral">Cancelled</Badge>;
    default:
      return <Badge tone="info">Checking with NSE</Badge>;
  }
}

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  return { ok: res.ok, j };
}

function todayIso() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function plusYears(iso: string, years: number) {
  const [y, m, d] = iso.split("-");
  return `${Number(y) + years}-${m}-${d}`;
}

export function ClientNsePanel({ investorId }: { investorId: string }) {
  const toast = useToast();
  const [data, setData] = useState<PanelData | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);
  const [mandateOpen, setMandateOpen] = useState(false);
  const [uccOpen, setUccOpen] = useState(false);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [paying, setPaying] = useState<Order[] | null>(null);
  const [justPlaced, setJustPlaced] = useState<string | null>(null);
  const [sipChange, setSipChange] = useState<{ order: Order; mode: "pause" | "resume" | "topup" } | null>(null);
  const [formsOpen, setFormsOpen] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/investors/${investorId}/nse`, { cache: "no-store" });
    if (!res.ok) {
      setFailed(true);
      return;
    }
    setData(await res.json());
  }, [investorId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Mandates the client already has on NSE: fetched once per browser session for a linked client.
  const [importing, setImporting] = useState(false);
  const importMandates = useCallback(async (quiet: boolean) => {
    setImporting(true);
    try {
      const { ok, j } = await post(`/api/investors/${investorId}/nse`, { action: "import_mandates" });
      if (!ok) {
        if (!quiet) toast.error(j.error ?? "Could not read the mandates from NSE");
        return;
      }
      if (!quiet || j.imported?.added) {
        toast.success(j.imported?.found ? `${j.imported.found} mandate(s) on NSE${j.imported.added ? `, ${j.imported.added} new` : ""}` : "No mandates on NSE for this UCC");
      }
      await load();
    } finally {
      setImporting(false);
    }
  }, [investorId, load, toast]);
  const autoImported = useRef(false);
  useEffect(() => {
    if (!data || autoImported.current || !data.ucc || !data.canAct || !data.enabled) return;
    autoImported.current = true;
    const key = `nse-mandates:${investorId}:${data.ucc}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      /* private mode: fetch anyway */
    }
    void importMandates(true);
  }, [data, investorId, importMandates]);

  if (failed || !data) return null;
  if (!data.enabled && !data.orders.length && !data.mandates.length) return null;
  const act = data.canAct && data.enabled;

  async function refresh() {
    setRefreshing(true);
    try {
      const { ok, j } = await post(`/api/investors/${investorId}/nse`, { action: "refresh" });
      if (!ok) toast.error(j.error ?? "Could not check with NSE");
      else toast.success(j.orders?.changed || j.mandates?.changed || j.imported?.added ? "Updated from NSE" : "No change on NSE");
      await load();
    } finally {
      setRefreshing(false);
    }
  }

  async function orderAction(o: Order, action: "link" | "resend") {
    const { ok, j } = await post(`/api/nse/orders/${o.id}`, { action });
    if (!ok) return toast.error(j.error ?? "NSE did not answer");
    if (action === "link" && j.link) {
      await navigator.clipboard?.writeText(j.link);
      toast.success("Link copied — send it to the client");
      await load();
    } else toast.success("NSE has sent the client the authorisation again");
  }

  async function cancel(o: Order) {
    const yes = await confirmDialog({
      title: isPlan(o.kind) ? `Cancel this ${KIND_LABEL[o.kind]} on NSE?` : "Cancel this order on NSE?",
      message: `${o.schemeName ?? o.schemeCode} — NSE ${isPlan(o.kind) ? "registration" : "order"} ${o.exchangeRef}. This cannot be undone.`,
      confirmLabel: "Cancel on NSE",
      tone: "danger",
    });
    if (!yes) return;
    const { ok, j } = await post(`/api/nse/orders/${o.id}`, { action: "cancel", reasonCode: o.kind === "xsip" ? "13" : undefined, reasonText: "Requested by the client" });
    if (!ok) return toast.error(j.error ?? "NSE did not cancel it");
    toast.success("Cancelled on NSE");
    await load();
  }

  async function mandateAction(m: Mandate, action: "link" | "resend") {
    const { ok, j } = await post(`/api/nse/mandates/${m.id}`, { action });
    if (!ok) return toast.error(j.error ?? "NSE did not answer");
    if (action === "link" && j.link) {
      await navigator.clipboard?.writeText(j.link);
      toast.success("Link copied — send it to the client");
    } else toast.success("NSE has sent the client the authorisation again");
  }

  async function sendLink(url: string, channel: "email" | "whatsapp") {
    const { ok, j } = await post(url, { action: "send", channel });
    if (!ok) return toast.error(j.error ?? "Could not send");
    if (j.sent) toast.success(j.message);
    else if (channel === "whatsapp" && j.waMeUrl) {
      toast.info(`${j.message} Opening WhatsApp to send it yourself.`);
      window.open(j.waMeUrl, "_blank", "noopener");
    } else toast.error(j.message);
    await load();
  }

  async function checkPayment(o: Order) {
    const { ok, j } = await post(`/api/nse/orders/${o.id}`, { action: "check_payment" });
    if (!ok) return toast.error(j.error ?? "NSE did not answer");
    toast.success("Payment status checked with NSE");
    await load();
  }

  const approved = data.mandates.filter((m) => m.status === "approved" && m.mandateId);
  const isUnpaid = (o: Order) =>
    o.kind === "purchase" && !!o.exchangeRef && (o.status === "placed" || o.status === "accepted") && o.paymentStatus !== "paid" && o.paymentStatus !== "requested" && o.paymentStatus !== "pending";
  const unpaidBuys = data.orders.filter(isUnpaid);
  const basketSize = new Map<string, number>();
  for (const o of data.orders) if (o.basketRef) basketSize.set(o.basketRef, (basketSize.get(o.basketRef) ?? 0) + 1);

  return (
    <section id="nse" className="card-surface scroll-mt-24 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="section-title flex items-center gap-2">
            <ArrowRightLeft className="size-4 text-muted-foreground" aria-hidden /> NSE MF Invest
            {data.env === "uat" && <Badge tone="info">UAT</Badge>}
          </h2>
          <p className="section-subtitle mt-0.5">
            UCC <span className="font-mono">{data.ucc ?? "not linked"}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {act && !data.ucc && (
            <Button size="sm" onClick={() => setRegisterOpen(true)} icon={<UserPlus className="size-4" aria-hidden />}>
              Register on NSE
            </Button>
          )}
          {act && (
            <Button size="sm" variant="ghost" onClick={() => setUccOpen(true)}>
              {data.ucc ? "Change UCC" : "Link UCC"}
            </Button>
          )}
          {act && data.ucc && (
            <>
              <Button size="sm" variant="ghost" loading={importing} onClick={() => importMandates(false)} icon={<Download className="size-4" aria-hidden />}>
                Fetch mandates
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setFormsOpen(true)} icon={<FileUp className="size-4" aria-hidden />}>
                Forms
              </Button>
              <Button size="sm" onClick={() => setMandateOpen(true)} icon={<Plus className="size-4" aria-hidden />}>
                Mandate
              </Button>
              <Button size="sm" variant="primary" onClick={() => setOrderOpen(true)} icon={<Plus className="size-4" aria-hidden />}>
                New order
              </Button>
            </>
          )}
          {act && (data.orders.length > 0 || data.mandates.length > 0) && (
            <Button size="sm" variant="ghost" loading={refreshing} onClick={refresh} icon={<RefreshCw className="size-4" aria-hidden />}>
              Check status
            </Button>
          )}
        </div>
      </div>

      {data.mandates.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Mandates</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="px-3 py-2 text-left">Mandate</th>
                  <th className="px-3 py-2 text-left">Bank</th>
                  <th className="px-3 py-2 text-right">Limit</th>
                  <th className="px-3 py-2 text-left">Status</th>
                  <th className="px-3 py-2 relative">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.mandates.map((m) => (
                  <tr key={m.id}>
                    <td className="px-3 py-2.5 align-top">
                      <div className="font-mono">{m.mandateId ?? "—"}</div>
                      <div className="text-xs text-muted-foreground">{m.mandateType === "E" ? "eNACH" : "Physical / scan"}{m.umrn ? ` · UMRN ${m.umrn}` : ""}</div>
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <div>{m.bankName ?? m.ifsc ?? "—"}</div>
                      <div className="font-mono text-xs text-muted-foreground">{m.accountMasked}</div>
                    </td>
                    <td className="px-3 py-2.5 align-top text-right tabular-nums">{formatMoney(m.amount)}</td>
                    <td className="px-3 py-2.5 align-top">
                      {mandateBadge(m)}
                      {m.remark && m.status !== "approved" && <div className="mt-1 text-xs text-muted-foreground">{m.remark}</div>}
                    </td>
                    <td className="px-3 py-2.5 align-top whitespace-nowrap text-right">
                      {act && m.status === "pending" && m.mandateType === "E" && (
                        <>
                          <button type="button" className="btn-icon" aria-label="Copy the client's authorisation link" title="Copy link" onClick={() => mandateAction(m, "link")}>
                            <Link2 className="size-4" aria-hidden />
                          </button>
                          <button type="button" className="btn-icon" aria-label="Resend the authorisation to the client" title="NSE resends to client" onClick={() => mandateAction(m, "resend")}>
                            <Send className="size-4" aria-hidden />
                          </button>
                          <button type="button" className="btn-icon" aria-label="Email the link to the client" title="Email from the firm" onClick={() => sendLink(`/api/nse/mandates/${m.id}`, "email")}>
                            <Mail className="size-4" aria-hidden />
                          </button>
                          <button type="button" className="btn-icon" aria-label="Send the link on WhatsApp" title="WhatsApp from the firm" onClick={() => sendLink(`/api/nse/mandates/${m.id}`, "whatsapp")}>
                            <MessageCircle className="size-4" aria-hidden />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="mt-4">
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Orders</h3>
        {data.orders.length === 0 ? (
          <p className="dash-empty">{data.ucc ? "No orders placed on NSE yet." : "Link the client's NSE UCC to place orders."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="px-3 py-2 text-left">Date</th>
                  <th className="px-3 py-2 text-left">Order</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <th className="px-3 py-2 text-left">Status</th>
                  <th className="px-3 py-2 relative">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.orders.map((o) => {
                  const open = o.status === "placed";
                  const unpaid = isUnpaid(o);
                  const runningSip = o.kind === "xsip" && o.status === "accepted" && !!o.exchangeRef;
                  const shareable = open || (o.kind === "purchase" && (o.paymentStatus === "requested" || o.paymentStatus === "pending") && !!o.paymentLink);
                  return (
                    <tr key={o.id}>
                      <td className="px-3 py-2.5 align-top whitespace-nowrap">
                        {formatDate(o.placedAt ?? o.createdAt)}
                        {o.placedVia === "client_login" ? (
                          <div className="text-xs text-muted-foreground">By the client</div>
                        ) : (
                          o.placedByName && <div className="text-xs text-muted-foreground">{o.placedByName}</div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-top">
                        <div>
                          <span className="font-medium">{KIND_LABEL[o.kind]}</span> · {o.schemeName ?? o.schemeCode}
                          {o.toSchemeName ? <> → {o.toSchemeName}</> : null}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {o.exchangeRef ? <span className="font-mono">#{o.exchangeRef}</span> : null}
                          {o.folioNo ? ` · Folio ${o.folioNo}` : ""}
                          {isPlan(o.kind) && o.frequency ? ` · ${o.frequency.toLowerCase()} from ${formatDate(o.startDate)}, ${o.installments} instalments` : ""}
                          {o.linkSentAt ? ` · link sent ${formatDate(o.linkSentAt)}` : ""}
                          {o.businessEntryId ? " · business entry drafted" : ""}
                        </div>
                        <OrderProgress o={o} basketSize={o.basketRef ? basketSize.get(o.basketRef) : undefined} />
                      </td>
                      <td className="px-3 py-2.5 align-top text-right tabular-nums whitespace-nowrap">
                        {o.allUnits ? "All units" : o.units ? `${Number(o.units).toLocaleString("en-IN")} units` : formatMoney(o.amount)}
                      </td>
                      <td className="px-3 py-2.5 align-top">
                        <div className="flex flex-wrap gap-1">
                          {orderBadge(o)}
                          {paymentBadge(o)}
                        </div>
                        {(o.exchangeRemark || o.error) && o.status !== "accepted" && <div className="mt-1 text-xs text-muted-foreground">{o.error ?? o.exchangeRemark}</div>}
                        {o.paymentStatus === "failed" && o.paymentRemark && <div className="mt-1 text-xs text-muted-foreground">{o.paymentRemark}</div>}
                      </td>
                      <td className="px-3 py-2.5 align-top whitespace-nowrap text-right">
                        {act && open && o.exchangeRef && (
                          <>
                            <button type="button" className="btn-icon" aria-label="Copy the client's authorisation link" title={o.authLink ? "Copy link" : "Get link"} onClick={() => orderAction(o, "link")}>
                              {o.authLink ? <Copy className="size-4" aria-hidden /> : <Link2 className="size-4" aria-hidden />}
                            </button>
                            <button type="button" className="btn-icon" aria-label="Resend the authorisation to the client" title="NSE resends to client" onClick={() => orderAction(o, "resend")}>
                              <Send className="size-4" aria-hidden />
                            </button>
                          </>
                        )}
                        {act && shareable && (o.authLink || o.paymentLink) && (
                          <>
                            <button type="button" className="btn-icon" aria-label="Email the link to the client" title="Email from the firm" onClick={() => sendLink(`/api/nse/orders/${o.id}`, "email")}>
                              <Mail className="size-4" aria-hidden />
                            </button>
                            <button type="button" className="btn-icon" aria-label="Send the link on WhatsApp" title="WhatsApp from the firm" onClick={() => sendLink(`/api/nse/orders/${o.id}`, "whatsapp")}>
                              <MessageCircle className="size-4" aria-hidden />
                            </button>
                          </>
                        )}
                        {act && runningSip && !o.pausedFrom && (
                          <button type="button" className="btn-icon" aria-label="Pause this SIP on NSE" title="Pause SIP" onClick={() => setSipChange({ order: o, mode: "pause" })}>
                            <Pause className="size-4" aria-hidden />
                          </button>
                        )}
                        {act && runningSip && o.pausedFrom && (
                          <button type="button" className="btn-icon" aria-label="Resume this SIP on NSE" title="Resume SIP" onClick={() => setSipChange({ order: o, mode: "resume" })}>
                            <Play className="size-4" aria-hidden />
                          </button>
                        )}
                        {act && runningSip && (
                          <button type="button" className="btn-icon" aria-label="Top up this SIP every year" title="Top up SIP" onClick={() => setSipChange({ order: o, mode: "topup" })}>
                            <TrendingUp className="size-4" aria-hidden />
                          </button>
                        )}
                        {act && unpaid && o.exchangeRef && (
                          <button type="button" className="btn-icon" aria-label="Take payment through NSE" title="Pay through NSE" onClick={() => setPaying([o])}>
                            <IndianRupee className="size-4" aria-hidden />
                          </button>
                        )}
                        {act && o.kind === "purchase" && (o.paymentStatus === "requested" || o.paymentStatus === "pending") && (
                          <button type="button" className="btn-icon" aria-label="Check the payment with NSE" title="Check payment" onClick={() => checkPayment(o)}>
                            <RefreshCw className="size-4" aria-hidden />
                          </button>
                        )}
                        {act && o.exchangeRef && (open || (isPlan(o.kind) && o.status === "accepted")) && (
                          <button type="button" className="btn-icon" aria-label="Cancel on NSE" title="Cancel on NSE" onClick={() => cancel(o)}>
                            <X className="size-4" aria-hidden />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {registerOpen && <UccRegisterDialog investorId={investorId} onClose={() => setRegisterOpen(false)} onSaved={load} />}
      {paying && (
        <PayDialog
          investorId={investorId}
          orders={paying}
          others={unpaidBuys.filter((o) => !paying.some((p) => p.id === o.id))}
          mandates={approved}
          justPlaced={paying.some((p) => p.id === justPlaced)}
          onClose={() => setPaying(null)}
          onSaved={load}
        />
      )}
      {sipChange && <SipChangeDialog order={sipChange.order} mode={sipChange.mode} onClose={() => setSipChange(null)} onSaved={load} />}
      {formsOpen && <FormsDialog investorId={investorId} pan={data.pan} mandates={data.mandates} documents={data.documents ?? []} onClose={() => setFormsOpen(false)} onSaved={load} />}
      {uccOpen && <UccDialog investorId={investorId} current={data.ucc} onClose={() => setUccOpen(false)} onSaved={load} />}
      {mandateOpen && <MandateDialog investorId={investorId} onClose={() => setMandateOpen(false)} onSaved={load} />}
      {orderOpen && (
        <OrderDialog
          investorId={investorId}
          mandates={approved}
          onClose={() => setOrderOpen(false)}
          onSaved={load}
          onPlaced={(placed) => {
            // A purchase is not complete until NSE knows how it is paid: ask now — the whole cart at once.
            setJustPlaced(placed[0].id);
            setPaying(placed);
          }}
        />
      )}
    </section>
  );
}

// ─── Link UCC ───────────────────────────────────────────────────────────────

function UccDialog({ investorId, current, onClose, onSaved }: { investorId: string; current: string | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const [finding, setFinding] = useState(false);
  const [matches, setMatches] = useState<UccMatch[] | null>(null);
  const [typed, setTyped] = useState("");
  const [saving, setSaving] = useState<string | null>(null);

  async function find() {
    setFinding(true);
    try {
      const { ok, j } = await post(`/api/investors/${investorId}/nse/ucc`, { action: "find" });
      if (!ok) return toast.error(j.error ?? "NSE did not answer");
      setMatches(j.matches ?? []);
    } finally {
      setFinding(false);
    }
  }

  async function link(code: string | null) {
    setSaving(code ?? "");
    try {
      const { ok, j } = await post(`/api/investors/${investorId}/nse/ucc`, code ? { action: "link", clientCode: code } : { action: "unlink" });
      if (!ok) return toast.error(j.error ?? "Could not save");
      toast.success(code ? `UCC ${code} linked` : "UCC removed");
      await onSaved();
      onClose();
    } finally {
      setSaving(null);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>NSE UCC</DialogTitle>
        </DialogHeader>
        <div className="mt-3 space-y-4 text-sm">
          <Button onClick={find} loading={finding} icon={<Search className="size-4" aria-hidden />}>
            Find on NSE by PAN
          </Button>
          {matches && matches.length === 0 && <p className="dash-empty">NSE has no UCC for this PAN under the firm&apos;s member code.</p>}
          {matches && matches.length > 0 && (
            <ul className="space-y-2">
              {matches.map((m) => (
                <li key={m.clientCode} className="flex items-center justify-between gap-3 rounded-md bg-secondary/70 px-3 py-2">
                  <div>
                    <div className="font-mono font-medium">{m.clientCode}</div>
                    <div className="text-xs text-muted-foreground">{[m.name, m.holding, m.taxStatus, m.clientType].filter(Boolean).join(" · ")}</div>
                  </div>
                  <Button size="sm" variant={m.clientCode === current ? "ghost" : "primary"} loading={saving === m.clientCode} disabled={m.clientCode === current} onClick={() => link(m.clientCode)}>
                    {m.clientCode === current ? "Linked" : "Link"}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <Field label="Or type the UCC" hint="Checked on NSE before it is saved">
            {(id, d) => (
              <div className="flex gap-2">
                <input id={id} aria-describedby={d} className="input-base w-full font-mono" value={typed} onChange={(e) => setTyped(e.target.value.trim())} autoComplete="off" />
                <Button disabled={!typed} loading={saving === typed && !!typed} onClick={() => link(typed)}>
                  Link
                </Button>
              </div>
            )}
          </Field>
        </div>
        <DialogFooter>
          {current && (
            <Button variant="ghost" loading={saving === ""} onClick={() => link(null)}>
              Remove UCC
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Register mandate ───────────────────────────────────────────────────────

function MandateDialog({ investorId, onClose, onSaved }: { investorId: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const today = todayIso();
  const [banks, setBanks] = useState<Bank[] | null>(null);
  const [bankError, setBankError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [f, setF] = useState({
    amount: "",
    mandateType: "E" as "E" | "X",
    startDate: today,
    endDate: plusYears(today, 30),
    bank: "",
    accountNo: "",
    accountType: "SB" as "SB" | "CB" | "NE" | "NO",
    ifsc: "",
  });

  useEffect(() => {
    void (async () => {
      const res = await fetch(`/api/investors/${investorId}/nse/ucc`, { cache: "no-store" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBankError(j.error ?? "Could not read the client's banks from NSE");
        setBanks([]);
        setF((x) => ({ ...x, bank: "typed" }));
        return;
      }
      const list: Bank[] = j.match?.banks ?? [];
      setBanks(list);
      const dflt = list.find((b) => b.isDefault) ?? list[0];
      setF((x) => ({ ...x, bank: dflt ? String(dflt.index) : "typed" }));
    })();
  }, [investorId]);

  async function save() {
    setSaving(true);
    try {
      const typed = f.bank === "typed";
      const { ok, j } = await post(`/api/investors/${investorId}/nse/mandates`, {
        amount: Number(f.amount),
        mandateType: f.mandateType,
        startDate: f.startDate,
        endDate: f.endDate,
        bankIndex: typed ? null : Number(f.bank),
        accountNo: typed ? f.accountNo : null,
        accountType: typed ? f.accountType : undefined,
        ifsc: typed ? f.ifsc : null,
      });
      if (!ok) return toast.error(j.error ?? "Could not register the mandate");
      const m = j.mandate as Mandate;
      if (m.status === "failed") toast.error(`NSE did not register it: ${m.remark ?? "rejected"}`);
      else if (j.link) {
        await navigator.clipboard?.writeText(j.link);
        toast.success(`Mandate ${m.mandateId} registered — the client's eNACH link is copied`);
      } else toast.success(m.mandateId ? `Mandate ${m.mandateId} registered` : "Sent to NSE — the status check will confirm it");
      await onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Register a mandate on NSE</DialogTitle>
        </DialogHeader>
        <div className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <Field label="Maximum debit (₹)" required>
            {(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" className="input-base w-full" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, "") })} />}
          </Field>
          <Field label="Type">
            {(id) => (
              <select id={id} className="input-base w-full" value={f.mandateType} onChange={(e) => setF({ ...f, mandateType: e.target.value as "E" | "X" })}>
                <option value="E">eNACH (client authorises online)</option>
                <option value="X">Physical / scan</option>
              </select>
            )}
          </Field>
          <Field label="Start date" required>
            {(id) => <DateField id={id} className="input-base w-full" value={f.startDate} min={today} onChange={(e) => setF({ ...f, startDate: e.target.value })} />}
          </Field>
          <Field label="End date" required>
            {(id) => <DateField id={id} className="input-base w-full" value={f.endDate} min={f.startDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} />}
          </Field>
          <Field label="Bank" className="sm:col-span-2" hint={bankError ?? (banks?.length ? "The banks on the client's NSE record" : undefined)}>
            {(id, d) =>
              banks === null ? (
                <div className="h-9 animate-pulse rounded-md bg-secondary/60" aria-label="Loading banks" />
              ) : (
                <select id={id} aria-describedby={d} className="input-base w-full" value={f.bank} onChange={(e) => setF({ ...f, bank: e.target.value })}>
                  {banks.map((b) => (
                    <option key={b.index} value={String(b.index)}>
                      {[b.bankName || b.ifsc, b.accountMasked, b.accountType, b.isDefault ? "default" : ""].filter(Boolean).join(" · ")}
                    </option>
                  ))}
                  <option value="typed">Another account…</option>
                </select>
              )
            }
          </Field>
          {f.bank === "typed" && (
            <>
              <Field label="Account number" required>
                {(id) => <input id={id} className="input-base w-full font-mono" value={f.accountNo} onChange={(e) => setF({ ...f, accountNo: e.target.value.replace(/\s+/g, "") })} autoComplete="off" />}
              </Field>
              <Field label="IFSC" required>
                {(id) => <input id={id} className="input-base w-full font-mono" value={f.ifsc} onChange={(e) => setF({ ...f, ifsc: e.target.value.toUpperCase().trim() })} autoComplete="off" />}
              </Field>
              <Field label="Account type">
                {(id) => (
                  <select id={id} className="input-base w-full" value={f.accountType} onChange={(e) => setF({ ...f, accountType: e.target.value as typeof f.accountType })}>
                    <option value="SB">Savings</option>
                    <option value="CB">Current</option>
                    <option value="NE">NRE</option>
                    <option value="NO">NRO</option>
                  </select>
                )}
              </Field>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} disabled={!f.amount || !f.bank} onClick={save}>
            Register on NSE
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── New order ──────────────────────────────────────────────────────────────

const FREQS = ["MONTHLY", "WEEKLY", "FORTNIGHTLY", "QUARTERLY", "SEMI-ANNUAL", "ANNUAL"] as const;

/** NSE lists one fund under several codes by amount band: show each code's limits. */
function schemeRange(s: Scheme): string | null {
  const min = Number(s.minPurchase ?? 0);
  const max = Number(s.maxPurchase ?? 0);
  const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  if (min > 0 && max > 0 && max < 1e8) return `${inr(min)} – ${inr(max)}`;
  if (min > 0) return `from ${inr(min)}`;
  return null;
}

function SchemePicker({ purpose, value, onPick }: { purpose: "purchase" | "redemption" | "sip"; value: Scheme | null; onPick: (s: Scheme | null) => void }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<Scheme[]>([]);
  const [empty, setEmpty] = useState<{ listLoaded: boolean; lastError: string | null } | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (q.trim().length < 2) {
      setList([]);
      setEmpty(null);
      return;
    }
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      const res = await fetch(`/api/nse/schemes?for=${purpose}&q=${encodeURIComponent(q.trim())}`, { signal: ctl.signal }).catch(() => null);
      if (!res?.ok) return;
      const j = (await res.json()) as { schemes: Scheme[]; listLoaded?: boolean; lastError?: string | null };
      setList(j.schemes);
      setEmpty(j.schemes.length ? null : { listLoaded: j.listLoaded ?? true, lastError: j.lastError ?? null });
    }, 250);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, purpose, tick]);

  // The firm's NSE scheme list is loaded nightly; when it is still empty, load it from here.
  async function loadList() {
    setLoadingList(true);
    try {
      const res = await fetch("/api/integrations/nse-mf/schemes", { method: "POST" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) setEmpty({ listLoaded: false, lastError: j.error ?? "NSE did not send its scheme list" });
      else setTick((n) => n + 1);
    } finally {
      setLoadingList(false);
    }
  }

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md bg-secondary/70 px-3 py-2">
        <div>
          <div className="font-medium">{value.schemeName}</div>
          <div className="font-mono text-xs text-muted-foreground">{value.schemeCode}{value.isin ? ` · ${value.isin}` : ""}</div>
        </div>
        <button type="button" className="btn-icon" aria-label="Change scheme" onClick={() => onPick(null)}>
          <X className="size-4" aria-hidden />
        </button>
      </div>
    );
  }
  return (
    <div>
      <input className="input-base w-full" placeholder="Search scheme name, code or ISIN" aria-label="Search scheme" value={q} onChange={(e) => setQ(e.target.value)} />
      {list.length > 0 && (
        <ul className="mt-1 max-h-56 overflow-y-auto rounded-md border bg-popover">
          {list.map((s) => (
            <li key={s.schemeCode}>
              <button type="button" className="w-full px-3 py-2 text-left hover:bg-secondary" onClick={() => onPick(s)}>
                <div>{s.schemeName}</div>
                <div className="text-xs text-muted-foreground">
                  <span className="font-mono">{s.schemeCode}</span>
                  {schemeRange(s) && <span> · {schemeRange(s)}</span>}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      {q.trim().length >= 2 && list.length === 0 && empty && (
        empty.listLoaded ? (
          <p className="mt-1 text-xs text-muted-foreground">No scheme found.</p>
        ) : (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md bg-secondary/70 px-3 py-2 text-xs">
            <span className="text-muted-foreground">
              NSE&apos;s scheme list is not loaded yet.
              {empty.lastError && <span className="text-destructive"> NSE: {empty.lastError}</span>}
            </span>
            <Button size="sm" loading={loadingList} icon={<RefreshCw className="size-3.5" aria-hidden />} onClick={loadList}>
              {loadingList ? "Loading from NSE…" : "Load from NSE"}
            </Button>
          </div>
        )
      )}
    </div>
  );
}

type OrderKind = Order["kind"];

function OrderDialog({ investorId, mandates, onClose, onSaved, onPlaced }: { investorId: string; mandates: Mandate[]; onClose: () => void; onSaved: () => Promise<void>; onPlaced?: (orders: Order[]) => void }) {
  const toast = useToast();
  const today = todayIso();
  const [kind, setKind] = useState<OrderKind>("purchase");
  const [scheme, setScheme] = useState<Scheme | null>(null);
  const [toScheme, setToScheme] = useState<Scheme | null>(null);
  const [saving, setSaving] = useState(false);
  const [f, setF] = useState({
    buySellType: "FRESH" as "FRESH" | "ADDITIONAL",
    amount: "",
    folioNo: "",
    redeemBy: "amount" as "amount" | "units" | "all",
    units: "",
    frequency: "MONTHLY" as (typeof FREQS)[number],
    startDate: today,
    installments: "60",
    mandateId: mandates[0]?.mandateId ?? "",
    firstOrderToday: false,
    stepUp: false,
    stepUpAmount: "",
    stepUpFrequency: "annual" as "annual" | "semi-annual",
  });
  // The cart: several purchases placed together, then paid in one go.
  const [cart, setCart] = useState<Array<{ scheme: Scheme; buySellType: "FRESH" | "ADDITIONAL"; amount: number; folioNo: string | null }>>([]);
  const lineReady = !!scheme && Number(f.amount) > 0 && (f.buySellType === "FRESH" || !!f.folioNo);
  function addToCart() {
    if (!scheme || !lineReady) return;
    setCart((c) => [...c, { scheme, buySellType: f.buySellType, amount: Number(f.amount), folioNo: f.folioNo || null }]);
    setScheme(null);
    setF((x) => ({ ...x, amount: "", folioNo: "", buySellType: "FRESH" }));
  }
  const stepUpStart = addMonthsIso(f.startDate, f.stepUpFrequency === "annual" ? 12 : 6);

  const twoSchemes = kind === "switch" || kind === "stp";
  const purpose = kind === "xsip" ? "sip" : kind === "purchase" ? "purchase" : "redemption";
  const min = scheme ? Number((f.buySellType === "ADDITIONAL" ? scheme.additionalMinPurchase : scheme.minPurchase) ?? 0) : 0;
  const byWhat = f.redeemBy === "all" ? "all units" : f.redeemBy === "units" ? `${f.units} units` : formatMoney(f.amount);

  async function placeCart() {
    const lines = [...cart, ...(lineReady && scheme ? [{ scheme, buySellType: f.buySellType, amount: Number(f.amount), folioNo: f.folioNo || null }] : [])];
    if (!lines.length) return toast.error("Pick a scheme and amount");
    const total = lines.reduce((a, l) => a + l.amount, 0);
    const yes = await confirmDialog({
      title: "Send this to NSE?",
      message: `Buy ${lines.map((l) => `${formatMoney(l.amount)} of ${l.scheme.schemeName}`).join("; ")} — ${formatMoney(total)} in all. Next you choose how the client pays for all of it; the client then approves and pays on one NSE link.`,
      confirmLabel: lines.length > 1 ? `Place ${lines.length} orders` : "Place on NSE",
    });
    if (!yes) return;
    setSaving(true);
    const placed: Order[] = [];
    const problems: string[] = [];
    try {
      for (const l of lines) {
        const { ok, j } = await post(`/api/investors/${investorId}/nse/orders`, { kind: "purchase", schemeCode: l.scheme.schemeCode, buySellType: l.buySellType, amount: l.amount, folioNo: l.folioNo });
        const o = j.order as Order | undefined;
        if (ok && o?.status === "placed" && o.exchangeRef) placed.push(o);
        else problems.push(`${l.scheme.schemeName}: ${!ok ? j.error ?? "not placed" : o?.status === "rejected" ? `NSE rejected it — ${o.error ?? o.exchangeRemark ?? ""}` : "NSE's answer did not arrive; the status check will find it — do not place it again"}`);
      }
    } finally {
      setSaving(false);
    }
    if (problems.length) toast.error(problems.join(" · "));
    await onSaved();
    onClose();
    if (placed.length) {
      toast.success(`Placed on NSE: ${placed.length} order${placed.length > 1 ? "s" : ""}. Now choose how the client pays.`);
      onPlaced?.(placed);
    }
  }

  async function place() {
    if (kind === "purchase" && onPlaced) return placeCart();
    if (!scheme) return toast.error("Pick a scheme");
    if (twoSchemes && !toScheme) return toast.error("Pick the scheme the money goes into");
    const out = {
      allUnits: f.redeemBy === "all",
      units: f.redeemBy === "units" ? Number(f.units) : null,
      amount: f.redeemBy === "amount" ? Number(f.amount) : null,
    };
    const planFields = {
      frequency: f.frequency,
      startDate: f.startDate,
      installments: Number(f.installments),
      firstOrderToday: f.firstOrderToday,
      folioNo: f.folioNo || null,
      units: f.redeemBy === "units" ? Number(f.units) : null,
      amount: f.redeemBy === "units" ? null : Number(f.amount),
    };
    const body =
      kind === "purchase"
        ? { kind, schemeCode: scheme.schemeCode, buySellType: f.buySellType, amount: Number(f.amount), folioNo: f.folioNo || null }
        : kind === "redemption"
          ? { kind, schemeCode: scheme.schemeCode, folioNo: f.folioNo, ...out }
          : kind === "switch"
            ? { kind, schemeCode: scheme.schemeCode, toSchemeCode: toScheme!.schemeCode, buySellType: f.buySellType, folioNo: f.folioNo || null, ...out }
            : kind === "stp"
              ? { kind, schemeCode: scheme.schemeCode, toSchemeCode: toScheme!.schemeCode, buySellType: f.buySellType, ...planFields }
              : kind === "swp"
                ? { kind, schemeCode: scheme.schemeCode, ...planFields }
                : {
                    kind,
                    schemeCode: scheme.schemeCode,
                    amount: Number(f.amount),
                    frequency: f.frequency,
                    startDate: f.startDate,
                    installments: Number(f.installments),
                    mandateId: f.mandateId,
                    firstOrderToday: f.firstOrderToday,
                    folioNo: f.folioNo || null,
                    stepUp: f.stepUp ? { amount: Number(f.stepUpAmount), frequency: f.stepUpFrequency, startDate: stepUpStart, endDate: null } : null,
                  };
    const each = f.redeemBy === "units" ? `${f.units} units` : formatMoney(f.amount);
    const when = `${f.frequency.toLowerCase()} from ${formatDate(f.startDate)}, ${f.installments} instalments`;
    const summary =
      kind === "redemption"
        ? `Redeem ${byWhat} of ${scheme.schemeName}, folio ${f.folioNo}.`
        : kind === "purchase"
          ? `Buy ${formatMoney(f.amount)} of ${scheme.schemeName}${f.buySellType === "ADDITIONAL" ? ` in folio ${f.folioNo}` : ""}.`
          : kind === "switch"
            ? `Switch ${byWhat} from ${scheme.schemeName} to ${toScheme!.schemeName}${f.folioNo ? `, folio ${f.folioNo}` : ""}.`
            : kind === "stp"
              ? `STP of ${each} ${when}, from ${scheme.schemeName} to ${toScheme!.schemeName}.`
              : kind === "swp"
                ? `SWP of ${each} ${when}, from ${scheme.schemeName} to the client's bank on NSE.`
                : `SIP of ${formatMoney(f.amount)} ${when} in ${scheme.schemeName}, mandate ${f.mandateId}.`;
    const yes = await confirmDialog({
      title: "Send this to NSE?",
      message: `${summary} ${kind === "purchase" ? "Next you choose how the client pays; the client then approves and pays on NSE's link." : "The client then authorises it on NSE's link."}`,
      confirmLabel: "Place on NSE",
    });
    if (!yes) return;
    setSaving(true);
    try {
      const { ok, j } = await post(`/api/investors/${investorId}/nse/orders`, body);
      if (!ok) return toast.error(j.error ?? "Could not place the order");
      const o = j.order as Order;
      if (o.status === "placed") {
        if (o.authLink) {
          await navigator.clipboard?.writeText(o.authLink);
          toast.success(`Placed on NSE (#${o.exchangeRef}). The client's link is copied — NSE has also emailed / texted it.`);
        } else toast.success(`Placed on NSE (#${o.exchangeRef}). NSE emails / texts the client to authorise it.`);
      } else if (o.status === "rejected") toast.error(`NSE rejected it: ${o.error ?? o.exchangeRemark ?? ""}`);
      else toast.info("Sent — NSE's answer did not arrive. The status check will find it; do not place it again.");
      await onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  const tab = (k: OrderKind, label: string) => (
    <button
      type="button"
      aria-pressed={kind === k}
      className={`shrink-0 rounded-md px-3 py-1.5 text-sm ${kind === k ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}
      onClick={() => {
        setKind(k);
        setScheme(null);
        setToScheme(null);
        setF((x) => ({ ...x, redeemBy: "amount" }));
      }}
    >
      {label}
    </button>
  );

  const money = (label: string) => (
    <Field label={label} required hint={kind === "purchase" && min > 0 ? `Minimum ${formatMoney(min)}` : undefined}>
      {(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" className="input-base w-full" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, "") })} />}
    </Field>
  );
  const folio = (required: boolean) => (
    <Field label="Folio" required={required} optional={!required}>
      {(id) => <input id={id} className="input-base w-full font-mono" value={f.folioNo} onChange={(e) => setF({ ...f, folioNo: e.target.value.trim() })} />}
    </Field>
  );
  const freshOrAdditional = (label: string) => (
    <Field label={label}>
      {(id) => (
        <select id={id} className="input-base w-full" value={f.buySellType} onChange={(e) => setF({ ...f, buySellType: e.target.value as "FRESH" | "ADDITIONAL" })}>
          <option value="FRESH">Fresh (new folio)</option>
          <option value="ADDITIONAL">Additional (existing folio)</option>
        </select>
      )}
    </Field>
  );
  const unitsField = (
    <Field label="Units" required>
      {(id) => <input id={id} inputMode="decimal" className="input-base w-full" value={f.units} onChange={(e) => setF({ ...f, units: e.target.value.replace(/[^\d.]/g, "") })} />}
    </Field>
  );
  const byPicker = (allowAll: boolean) => (
    <Field label={allowAll ? "How much" : "Each instalment in"}>
      {(id) => (
        <select id={id} className="input-base w-full" value={f.redeemBy} onChange={(e) => setF({ ...f, redeemBy: e.target.value as typeof f.redeemBy })}>
          <option value="amount">An amount</option>
          <option value="units">A number of units</option>
          {allowAll && <option value="all">All units</option>}
        </select>
      )}
    </Field>
  );
  const schedule = (
    <>
      <Field label="Frequency">
        {(id) => (
          <select id={id} className="input-base w-full" value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value as typeof f.frequency })}>
            {FREQS.map((x) => (
              <option key={x} value={x}>
                {x.charAt(0) + x.slice(1).toLowerCase()}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Start date" required hint="NSE checks the date is one the scheme allows">
        {(id) => <DateField id={id} className="input-base w-full" value={f.startDate} min={today} onChange={(e) => setF({ ...f, startDate: e.target.value })} aria-label="Start date" />}
      </Field>
      <Field label="Instalments" required>
        {(id) => <input id={id} inputMode="numeric" className="input-base w-full" value={f.installments} onChange={(e) => setF({ ...f, installments: e.target.value.replace(/\D/g, "") })} />}
      </Field>
    </>
  );
  const firstToday = (
    <label className="flex items-center gap-2 sm:col-span-2">
      <input type="checkbox" checked={f.firstOrderToday} onChange={(e) => setF({ ...f, firstOrderToday: e.target.checked })} />
      First instalment today
    </label>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>New order on NSE</DialogTitle>
        </DialogHeader>
        <div className="mt-3 flex max-w-full gap-1 overflow-x-auto rounded-lg bg-secondary p-1">
          {tab("purchase", "Buy")}
          {tab("redemption", "Redeem")}
          {tab("switch", "Switch")}
          {tab("xsip", "SIP")}
          {tab("stp", "STP")}
          {tab("swp", "SWP")}
        </div>
        <div className="mt-4 space-y-3 text-sm">
          <Field label={twoSchemes ? "From scheme" : "Scheme"} required>
            {() => <SchemePicker purpose={purpose} value={scheme} onPick={setScheme} />}
          </Field>
          {twoSchemes && (
            <Field label="Into scheme" required>
              {() => <SchemePicker purpose="purchase" value={toScheme} onPick={setToScheme} />}
            </Field>
          )}

          {kind === "purchase" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {freshOrAdditional("Purchase")}
              {money("Amount (₹)")}
              {f.buySellType === "ADDITIONAL" && folio(true)}
              {onPlaced && (
                <div className="sm:col-span-2">
                  <Button size="sm" variant="ghost" disabled={!lineReady} onClick={addToCart} icon={<Plus className="size-4" aria-hidden />}>
                    Add another scheme
                  </Button>
                </div>
              )}
              {cart.length > 0 && (
                <ul className="divide-y divide-border rounded-md bg-secondary/60 px-3 sm:col-span-2">
                  {cart.map((l, i) => (
                    <li key={`${l.scheme.schemeCode}-${i}`} className="flex items-center justify-between gap-2 py-1.5">
                      <span className="min-w-0">
                        <span className="block truncate">{l.scheme.schemeName}</span>
                        <span className="text-xs text-muted-foreground">
                          {l.buySellType === "ADDITIONAL" ? `Folio ${l.folioNo}` : "New folio"}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 tabular-nums">
                        {formatMoney(l.amount)}
                        <button type="button" className="btn-icon" aria-label={`Remove ${l.scheme.schemeName}`} onClick={() => setCart((c) => c.filter((_, j) => j !== i))}>
                          <Trash2 className="size-4" aria-hidden />
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {(kind === "redemption" || kind === "switch") && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {folio(kind === "redemption")}
              {byPicker(true)}
              {f.redeemBy === "amount" && money("Amount (₹)")}
              {f.redeemBy === "units" && unitsField}
              {kind === "switch" && freshOrAdditional("Into")}
            </div>
          )}

          {kind === "xsip" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {money("Instalment (₹)")}
              {schedule}
              <Field label="Mandate" required hint={mandates.length ? undefined : "No approved mandate yet — register one first, or type an existing NSE mandate ID"}>
                {(id, d) =>
                  mandates.length ? (
                    <select id={id} aria-describedby={d} className="input-base w-full" value={f.mandateId} onChange={(e) => setF({ ...f, mandateId: e.target.value })}>
                      {mandates.map((m) => (
                        <option key={m.id} value={m.mandateId ?? ""}>
                          {m.mandateId} · limit {formatMoney(m.amount)} · {m.bankName ?? m.accountMasked}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input id={id} aria-describedby={d} className="input-base w-full font-mono" value={f.mandateId} onChange={(e) => setF({ ...f, mandateId: e.target.value.trim() })} />
                  )
                }
              </Field>
              {folio(false)}
              {firstToday}
              <label className="flex items-center gap-2 sm:col-span-2">
                <input type="checkbox" checked={f.stepUp} onChange={(e) => setF({ ...f, stepUp: e.target.checked })} />
                Step up the instalment
              </label>
              {f.stepUp && (
                <>
                  <Field label="Increase by (₹)" required hint={`From ${formatDate(stepUpStart)}`}>
                    {(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" className="input-base w-full" value={f.stepUpAmount} onChange={(e) => setF({ ...f, stepUpAmount: e.target.value.replace(/[^\d.]/g, "") })} />}
                  </Field>
                  <Field label="Every">
                    {(id) => (
                      <select id={id} className="input-base w-full" value={f.stepUpFrequency} onChange={(e) => setF({ ...f, stepUpFrequency: e.target.value as "annual" | "semi-annual" })}>
                        <option value="annual">Year</option>
                        <option value="semi-annual">Six months</option>
                      </select>
                    )}
                  </Field>
                </>
              )}
            </div>
          )}

          {(kind === "stp" || kind === "swp") && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {byPicker(false)}
              {f.redeemBy === "units" ? unitsField : money("Instalment (₹)")}
              {schedule}
              {folio(false)}
              {kind === "stp" && freshOrAdditional("Into")}
              {firstToday}
              {kind === "swp" && <p className="text-xs text-muted-foreground sm:col-span-2">Paid into the client&apos;s default bank on their NSE record.</p>}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={kind === "purchase" && onPlaced ? !cart.length && !lineReady : !scheme || (twoSchemes && !toScheme) || (kind === "xsip" && f.stepUp && !(Number(f.stepUpAmount) > 0))}
            onClick={place}
          >
            {kind === "purchase" && cart.length ? `Place ${cart.length + (lineReady ? 1 : 0)} orders` : "Place on NSE"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Pay through NSE ────────────────────────────────────────────────────────

const PAY_MODES = [
  ["UPI", "UPI (collect request to the client's UPI app)"],
  ["NETBANKING", "Net banking (a link the client opens)"],
  ["MANDATE", "Mandate (debit an approved mandate)"],
  ["NEFT", "NEFT — already transferred"],
  ["RTGS", "RTGS — already transferred"],
  ["CHEQUE", "Cheque"],
] as const;

function PayDialog({
  investorId,
  orders,
  others,
  mandates,
  justPlaced,
  onClose,
  onSaved,
}: {
  investorId: string;
  /** The orders being paid; the first is the one the payment is sent from. */
  orders: Order[];
  /** The client's other unpaid purchases, which may join this payment (the cart). */
  others: Order[];
  mandates: Mandate[];
  justPlaced?: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const toast = useToast();
  const today = todayIso();
  const order = orders[0];
  const [banks, setBanks] = useState<Bank[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [extra, setExtra] = useState<string[]>([]);
  const paying = [...orders, ...others.filter((o) => extra.includes(o.id))];
  const total = paying.reduce((a, o) => a + Number(o.amount ?? 0), 0);
  // A mandate whose limit covers the payment is easiest for the client; else net banking.
  const covering = mandates.filter((m) => Number(m.amount ?? 0) >= total);
  const [f, setF] = useState({
    mode: (covering.length ? "MANDATE" : "NETBANKING") as (typeof PAY_MODES)[number][0],
    bank: "",
    vpa: "",
    utr: "",
    chequeNo: "",
    chequeDate: today,
    mandateId: (covering[0] ?? mandates[0])?.mandateId ?? "",
  });

  useEffect(() => {
    void (async () => {
      const res = await fetch(`/api/investors/${investorId}/nse/ucc`, { cache: "no-store" });
      const j = await res.json().catch(() => ({}));
      const list: Bank[] = res.ok ? j.match?.banks ?? [] : [];
      setBanks(list);
      const dflt = list.find((b) => b.isDefault) ?? list[0];
      if (dflt) setF((x) => ({ ...x, bank: String(dflt.index) }));
    })();
  }, [investorId]);

  const needsBank = f.mode === "UPI" || f.mode === "NETBANKING" || f.mode === "CHEQUE";

  async function pay() {
    setSaving(true);
    try {
      const { ok, j } = await post(`/api/nse/orders/${order.id}`, {
        action: "pay",
        mode: f.mode,
        bankIndex: needsBank && f.bank ? Number(f.bank) : null,
        vpa: f.mode === "UPI" ? f.vpa : null,
        utr: f.mode === "NEFT" || f.mode === "RTGS" ? f.utr : null,
        chequeNo: f.mode === "CHEQUE" ? f.chequeNo : null,
        chequeDate: f.mode === "CHEQUE" ? f.chequeDate : null,
        mandateId: f.mode === "MANDATE" ? f.mandateId : null,
        alsoOrderIds: paying.slice(1).map((o) => o.id),
      });
      if (!ok) return toast.error(j.error ?? "NSE did not take the payment");
      const o = j.order as Order;
      if (o.paymentLink) {
        await navigator.clipboard?.writeText(o.paymentLink);
        toast.success("NSE's payment link is copied. Send it by Email or WhatsApp on the order; the client approves and pays there.");
      } else if (f.mode === "UPI") toast.success("Collect request sent — the client approves it in their UPI app.");
      else toast.success("Recorded with NSE — the status check confirms it.");
      await onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{justPlaced ? "How will the client pay?" : "Pay through NSE"}</DialogTitle>
        </DialogHeader>
        <ul className="mt-2 divide-y divide-border text-sm">
          {orders.map((o) => (
            <li key={o.id} className="flex items-center justify-between gap-2 py-1">
              <span className="min-w-0 truncate">
                {o.schemeName ?? o.schemeCode} <span className="font-mono text-xs text-muted-foreground">#{o.exchangeRef}</span>
              </span>
              <span className="shrink-0 tabular-nums">{formatMoney(o.amount)}</span>
            </li>
          ))}
          {others.map((o) => (
            <li key={o.id} className="flex items-center justify-between gap-2 py-1">
              <label className="flex min-w-0 items-center gap-2">
                <input type="checkbox" checked={extra.includes(o.id)} onChange={(e) => setExtra((x) => (e.target.checked ? [...x, o.id] : x.filter((y) => y !== o.id)))} />
                <span className="truncate text-muted-foreground">
                  Also pay {o.schemeName ?? o.schemeCode} <span className="font-mono text-xs">#{o.exchangeRef}</span>
                </span>
              </label>
              <span className="shrink-0 tabular-nums text-muted-foreground">{formatMoney(o.amount)}</span>
            </li>
          ))}
          {paying.length > 1 && (
            <li className="flex items-center justify-between gap-2 py-1 font-medium">
              <span>{paying.length} orders, one payment</span>
              <span className="tabular-nums">{formatMoney(total)}</span>
            </li>
          )}
        </ul>
        <div className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <Field label="How the client pays" className="sm:col-span-2">
            {(id) => (
              <select id={id} className="input-base w-full" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as typeof f.mode })}>
                {PAY_MODES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {needsBank && (
            <Field label="From bank" className="sm:col-span-2" hint={banks && !banks.length ? "Could not read the client's banks from NSE" : "The banks on the client's NSE record"}>
              {(id, d) =>
                banks === null ? (
                  <div className="h-9 animate-pulse rounded-md bg-secondary/60" aria-label="Loading banks" />
                ) : (
                  <select id={id} aria-describedby={d} className="input-base w-full" value={f.bank} onChange={(e) => setF({ ...f, bank: e.target.value })}>
                    {banks.map((b) => (
                      <option key={b.index} value={String(b.index)}>
                        {[b.bankName || b.ifsc, b.accountMasked, b.isDefault ? "default" : ""].filter(Boolean).join(" · ")}
                      </option>
                    ))}
                  </select>
                )
              }
            </Field>
          )}
          {f.mode === "UPI" && (
            <Field label="Client's UPI ID" required className="sm:col-span-2">
              {(id) => <input id={id} className="input-base w-full" placeholder="name@bank" value={f.vpa} onChange={(e) => setF({ ...f, vpa: e.target.value.trim() })} autoComplete="off" />}
            </Field>
          )}
          {(f.mode === "NEFT" || f.mode === "RTGS") && (
            <Field label="UTR number" required className="sm:col-span-2">
              {(id) => <input id={id} className="input-base w-full font-mono" value={f.utr} onChange={(e) => setF({ ...f, utr: e.target.value.trim().toUpperCase() })} autoComplete="off" />}
            </Field>
          )}
          {f.mode === "CHEQUE" && (
            <>
              <Field label="Cheque number" required>
                {(id) => <input id={id} inputMode="numeric" className="input-base w-full font-mono" value={f.chequeNo} onChange={(e) => setF({ ...f, chequeNo: e.target.value.replace(/\D/g, "") })} />}
              </Field>
              <Field label="Cheque date" required>
                {(id) => <DateField id={id} className="input-base w-full" value={f.chequeDate} onChange={(e) => setF({ ...f, chequeDate: e.target.value })} />}
              </Field>
            </>
          )}
          {f.mode === "MANDATE" && (
            <Field label="Mandate" required className="sm:col-span-2" hint={mandates.length ? undefined : "No approved mandate on this client"}>
              {(id, d) => (
                <select id={id} aria-describedby={d} className="input-base w-full" value={f.mandateId} onChange={(e) => setF({ ...f, mandateId: e.target.value })}>
                  {mandates.map((m) => (
                    <option key={m.id} value={m.mandateId ?? ""}>
                      {m.mandateId} · limit {formatMoney(m.amount)} · {m.bankName ?? m.accountMasked}
                      {Number(m.amount ?? 0) < total ? " · below this payment" : ""}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} disabled={(needsBank && !f.bank) || (f.mode === "MANDATE" && !f.mandateId) || (f.mode === "UPI" && !f.vpa)} onClick={pay}>
            {f.mode === "UPI" ? "Send collect request" : f.mode === "NETBANKING" || f.mode === "MANDATE" ? "Get payment link" : "Record payment"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
