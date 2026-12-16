"use client";

/**
 * "NSE MF Invest" on the client page: the client's NSE UCC, mandates and
 * orders, and — for someone who may act on this client — New order (buy /
 * redeem / SIP), Register mandate, cancel, the client's authorisation link and
 * a resend. Hidden while the firm has not switched NSE orders on and the
 * client has nothing on NSE yet.
 */

import { useCallback, useEffect, useState } from "react";
import { ArrowRightLeft, Copy, Link2, Plus, RefreshCw, Search, Send, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Field } from "@/components/ui/Field";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { formatDate, formatMoney } from "@/lib/format";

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
  kind: "purchase" | "redemption" | "xsip";
  schemeCode: string | null;
  schemeName: string | null;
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
};

type PanelData = {
  connected: boolean;
  enabled: boolean;
  env: "live" | "uat" | null;
  ucc: string | null;
  pan: string | null;
  canAct: boolean;
  mandates: Mandate[];
  orders: Order[];
};

type Bank = { index: number; accountType: string; accountMasked: string; ifsc: string; bankName: string; isDefault: boolean };
type UccMatch = { clientCode: string; name: string; pan: string | null; holding: string | null; taxStatus: string | null; clientType: string | null; banks: Bank[] };
type Scheme = { schemeCode: string; schemeName: string; amcCode: string | null; isin: string | null; minPurchase: string | null; additionalMinPurchase: string | null; maxPurchase: string | null };

const KIND_LABEL: Record<Order["kind"], string> = { purchase: "Buy", redemption: "Redeem", xsip: "SIP" };

function orderBadge(o: Order) {
  const sip = o.kind === "xsip";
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

  if (failed || !data) return null;
  if (!data.enabled && !data.orders.length && !data.mandates.length) return null;
  const act = data.canAct && data.enabled;

  async function refresh() {
    setRefreshing(true);
    try {
      const { ok, j } = await post(`/api/investors/${investorId}/nse`, { action: "refresh" });
      if (!ok) toast.error(j.error ?? "Could not check with NSE");
      else toast.success(j.orders?.changed || j.mandates?.changed ? "Updated from NSE" : "No change on NSE");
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
      title: o.kind === "xsip" ? "Cancel this SIP on NSE?" : "Cancel this order on NSE?",
      message: `${o.schemeName ?? o.schemeCode} — NSE ${o.kind === "xsip" ? "registration" : "order"} ${o.exchangeRef}. This cannot be undone.`,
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

  const approved = data.mandates.filter((m) => m.status === "approved" && m.mandateId);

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
          {act && (
            <Button size="sm" variant="ghost" onClick={() => setUccOpen(true)}>
              {data.ucc ? "Change UCC" : "Link UCC"}
            </Button>
          )}
          {act && data.ucc && (
            <>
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
                  <th className="text-left">Mandate</th>
                  <th className="text-left">Bank</th>
                  <th className="text-right">Limit</th>
                  <th className="text-left">Status</th>
                  <th className="relative">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.mandates.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <div className="font-mono">{m.mandateId ?? "—"}</div>
                      <div className="text-xs text-muted-foreground">{m.mandateType === "E" ? "eNACH" : "Physical / scan"}{m.umrn ? ` · UMRN ${m.umrn}` : ""}</div>
                    </td>
                    <td>
                      <div>{m.bankName ?? m.ifsc ?? "—"}</div>
                      <div className="font-mono text-xs text-muted-foreground">{m.accountMasked}</div>
                    </td>
                    <td className="text-right tabular-nums">{formatMoney(m.amount)}</td>
                    <td>
                      {mandateBadge(m)}
                      {m.remark && m.status !== "approved" && <div className="mt-1 text-xs text-muted-foreground">{m.remark}</div>}
                    </td>
                    <td className="whitespace-nowrap text-right">
                      {act && m.status === "pending" && m.mandateType === "E" && (
                        <>
                          <button type="button" className="btn-icon" aria-label="Copy the client's authorisation link" title="Copy link" onClick={() => mandateAction(m, "link")}>
                            <Link2 className="size-4" aria-hidden />
                          </button>
                          <button type="button" className="btn-icon" aria-label="Resend the authorisation to the client" title="Resend to client" onClick={() => mandateAction(m, "resend")}>
                            <Send className="size-4" aria-hidden />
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
                  <th className="text-left">Date</th>
                  <th className="text-left">Order</th>
                  <th className="text-right">Amount</th>
                  <th className="text-left">Status</th>
                  <th className="relative">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.orders.map((o) => {
                  const open = o.status === "placed";
                  return (
                    <tr key={o.id}>
                      <td className="whitespace-nowrap">
                        {formatDate(o.placedAt ?? o.createdAt)}
                        {o.placedByName && <div className="text-xs text-muted-foreground">{o.placedByName}</div>}
                      </td>
                      <td>
                        <div>
                          <span className="font-medium">{KIND_LABEL[o.kind]}</span> · {o.schemeName ?? o.schemeCode}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {o.exchangeRef ? <span className="font-mono">#{o.exchangeRef}</span> : null}
                          {o.folioNo ? ` · Folio ${o.folioNo}` : ""}
                          {o.kind === "xsip" && o.frequency ? ` · ${o.frequency.toLowerCase()} from ${formatDate(o.startDate)}, ${o.installments} instalments` : ""}
                        </div>
                      </td>
                      <td className="text-right tabular-nums whitespace-nowrap">
                        {o.allUnits ? "All units" : o.units ? `${Number(o.units).toLocaleString("en-IN")} units` : formatMoney(o.amount)}
                      </td>
                      <td>
                        {orderBadge(o)}
                        {(o.exchangeRemark || o.error) && o.status !== "accepted" && <div className="mt-1 text-xs text-muted-foreground">{o.error ?? o.exchangeRemark}</div>}
                      </td>
                      <td className="whitespace-nowrap text-right">
                        {act && open && o.exchangeRef && (
                          <>
                            <button type="button" className="btn-icon" aria-label="Copy the client's authorisation link" title={o.authLink ? "Copy link" : "Get link"} onClick={() => orderAction(o, "link")}>
                              {o.authLink ? <Copy className="size-4" aria-hidden /> : <Link2 className="size-4" aria-hidden />}
                            </button>
                            <button type="button" className="btn-icon" aria-label="Resend the authorisation to the client" title="Resend to client" onClick={() => orderAction(o, "resend")}>
                              <Send className="size-4" aria-hidden />
                            </button>
                          </>
                        )}
                        {act && o.exchangeRef && (open || (o.kind === "xsip" && o.status === "accepted")) && (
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

      {uccOpen && <UccDialog investorId={investorId} current={data.ucc} onClose={() => setUccOpen(false)} onSaved={load} />}
      {mandateOpen && <MandateDialog investorId={investorId} onClose={() => setMandateOpen(false)} onSaved={load} />}
      {orderOpen && <OrderDialog investorId={investorId} mandates={approved} onClose={() => setOrderOpen(false)} onSaved={load} />}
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

function SchemePicker({ purpose, value, onPick }: { purpose: "purchase" | "redemption" | "sip"; value: Scheme | null; onPick: (s: Scheme | null) => void }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<Scheme[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) {
      setList([]);
      return;
    }
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      const res = await fetch(`/api/nse/schemes?for=${purpose}&q=${encodeURIComponent(q.trim())}`, { signal: ctl.signal }).catch(() => null);
      if (res?.ok) setList(((await res.json()) as { schemes: Scheme[] }).schemes);
    }, 250);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, purpose]);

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
                <div className="font-mono text-xs text-muted-foreground">{s.schemeCode}</div>
              </button>
            </li>
          ))}
        </ul>
      )}
      {q.trim().length >= 2 && list.length === 0 && <p className="mt-1 text-xs text-muted-foreground">No scheme found. If NSE&apos;s list has not been loaded, load it in Settings → Integrations.</p>}
    </div>
  );
}

function OrderDialog({ investorId, mandates, onClose, onSaved }: { investorId: string; mandates: Mandate[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const today = todayIso();
  const [kind, setKind] = useState<"purchase" | "redemption" | "xsip">("purchase");
  const [scheme, setScheme] = useState<Scheme | null>(null);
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
  });

  const purpose = kind === "xsip" ? "sip" : kind;
  const min = scheme ? Number((f.buySellType === "ADDITIONAL" ? scheme.additionalMinPurchase : scheme.minPurchase) ?? 0) : 0;

  async function place() {
    if (!scheme) return toast.error("Pick a scheme");
    const body =
      kind === "purchase"
        ? { kind, schemeCode: scheme.schemeCode, buySellType: f.buySellType, amount: Number(f.amount), folioNo: f.folioNo || null }
        : kind === "redemption"
          ? {
              kind,
              schemeCode: scheme.schemeCode,
              folioNo: f.folioNo,
              allUnits: f.redeemBy === "all",
              units: f.redeemBy === "units" ? Number(f.units) : null,
              amount: f.redeemBy === "amount" ? Number(f.amount) : null,
            }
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
            };
    const summary =
      kind === "redemption"
        ? `Redeem ${f.redeemBy === "all" ? "all units" : f.redeemBy === "units" ? `${f.units} units` : formatMoney(f.amount)} of ${scheme.schemeName}, folio ${f.folioNo}.`
        : kind === "purchase"
          ? `Buy ${formatMoney(f.amount)} of ${scheme.schemeName}${f.buySellType === "ADDITIONAL" ? ` in folio ${f.folioNo}` : ""}.`
          : `SIP of ${formatMoney(f.amount)} ${f.frequency.toLowerCase()} in ${scheme.schemeName} from ${formatDate(f.startDate)}, ${f.installments} instalments, mandate ${f.mandateId}.`;
    const yes = await confirmDialog({
      title: "Send this to NSE?",
      message: `${summary} The client then authorises it on NSE's link${kind === "purchase" ? " and pays" : ""}.`,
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

  const tab = (k: typeof kind, label: string) => (
    <button
      type="button"
      aria-pressed={kind === k}
      className={`rounded-md px-3 py-1.5 text-sm ${kind === k ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}
      onClick={() => {
        setKind(k);
        setScheme(null);
      }}
    >
      {label}
    </button>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>New order on NSE</DialogTitle>
        </DialogHeader>
        <div className="mt-3 inline-flex gap-1 rounded-lg bg-secondary p-1">
          {tab("purchase", "Buy")}
          {tab("redemption", "Redeem")}
          {tab("xsip", "SIP")}
        </div>
        <div className="mt-4 space-y-3 text-sm">
          <Field label="Scheme" required>
            {() => <SchemePicker purpose={purpose} value={scheme} onPick={setScheme} />}
          </Field>

          {kind === "purchase" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Purchase">
                {(id) => (
                  <select id={id} className="input-base w-full" value={f.buySellType} onChange={(e) => setF({ ...f, buySellType: e.target.value as "FRESH" | "ADDITIONAL" })}>
                    <option value="FRESH">Fresh (new folio)</option>
                    <option value="ADDITIONAL">Additional (existing folio)</option>
                  </select>
                )}
              </Field>
              <Field label="Amount (₹)" required hint={min > 0 ? `Minimum ${formatMoney(min)}` : undefined}>
                {(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" className="input-base w-full" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, "") })} />}
              </Field>
              {f.buySellType === "ADDITIONAL" && (
                <Field label="Folio" required>
                  {(id) => <input id={id} className="input-base w-full font-mono" value={f.folioNo} onChange={(e) => setF({ ...f, folioNo: e.target.value.trim() })} />}
                </Field>
              )}
            </div>
          )}

          {kind === "redemption" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Folio" required>
                {(id) => <input id={id} className="input-base w-full font-mono" value={f.folioNo} onChange={(e) => setF({ ...f, folioNo: e.target.value.trim() })} />}
              </Field>
              <Field label="Redeem">
                {(id) => (
                  <select id={id} className="input-base w-full" value={f.redeemBy} onChange={(e) => setF({ ...f, redeemBy: e.target.value as typeof f.redeemBy })}>
                    <option value="amount">An amount</option>
                    <option value="units">A number of units</option>
                    <option value="all">All units</option>
                  </select>
                )}
              </Field>
              {f.redeemBy === "amount" && (
                <Field label="Amount (₹)" required>
                  {(id) => <input id={id} inputMode="decimal" className="input-base w-full" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, "") })} />}
                </Field>
              )}
              {f.redeemBy === "units" && (
                <Field label="Units" required>
                  {(id) => <input id={id} inputMode="decimal" className="input-base w-full" value={f.units} onChange={(e) => setF({ ...f, units: e.target.value.replace(/[^\d.]/g, "") })} />}
                </Field>
              )}
            </div>
          )}

          {kind === "xsip" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Instalment (₹)" required>
                {(id) => <input id={id} inputMode="decimal" className="input-base w-full" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, "") })} />}
              </Field>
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
                {(id, d) => <DateField id={id} className="input-base w-full" value={f.startDate} min={today} onChange={(e) => setF({ ...f, startDate: e.target.value })} aria-label="Start date" />}
              </Field>
              <Field label="Instalments" required>
                {(id) => <input id={id} inputMode="numeric" className="input-base w-full" value={f.installments} onChange={(e) => setF({ ...f, installments: e.target.value.replace(/\D/g, "") })} />}
              </Field>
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
              <Field label="Folio" optional>
                {(id) => <input id={id} className="input-base w-full font-mono" value={f.folioNo} onChange={(e) => setF({ ...f, folioNo: e.target.value.trim() })} />}
              </Field>
              <label className="flex items-center gap-2 sm:col-span-2">
                <input type="checkbox" checked={f.firstOrderToday} onChange={(e) => setF({ ...f, firstOrderToday: e.target.checked })} />
                First instalment today
              </label>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} disabled={!scheme} onClick={place}>
            Place on NSE
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
