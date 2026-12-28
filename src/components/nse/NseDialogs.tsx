"use client";

/**
 * The client's NSE account and money: link a UCC, register a mandate, and say
 * how a purchase is paid. (Orders: NseOrderDialog. The client's links:
 * ShareDialog in nse-ui.)
 */

import { useEffect, useId, useState } from "react";
import { Banknote, Landmark, Repeat, ScrollText, Search, Smartphone, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { MoneyInput, SchemeName, amounts, focusChosen, post, rupees, todayIso } from "./nse-ui";
import { mandateLabel, type Bank, type Mandate, type Order } from "./nse-types";

type UccMatch = { clientCode: string; name: string; pan: string | null; holding: string | null; taxStatus: string | null; clientType: string | null; banks: Bank[] };

const bankText = (b: Bank) => [b.bankName || b.ifsc, b.accountMasked, b.isDefault ? "default" : ""].filter(Boolean).join(" · ");

/** The banks on the client's NSE record; null while they are being read. */
function useNseBanks(investorId: string) {
  const [state, setState] = useState<{ banks: Bank[]; error: string | null } | null>(null);
  useEffect(() => {
    let gone = false;
    void (async () => {
      const res = await fetch(`/api/investors/${investorId}/nse/ucc`, { cache: "no-store" }).catch(() => null);
      const j = await res?.json().catch(() => ({}));
      if (gone) return;
      setState(res?.ok ? { banks: j.match?.banks ?? [], error: null } : { banks: [], error: j?.error ?? "Could not read the client's banks from NSE" });
    })();
    return () => {
      gone = true;
    };
  }, [investorId]);
  return state;
}

// ─── Link UCC ───────────────────────────────────────────────────────────────

export function UccDialog({ investorId, current, onClose, onSaved }: { investorId: string; current: string | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const [finding, setFinding] = useState(false);
  const [matches, setMatches] = useState<UccMatch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [saving, setSaving] = useState<string | null>(null);

  async function find() {
    setFinding(true);
    setError(null);
    const { ok, j } = await post(`/api/investors/${investorId}/nse/ucc`, { action: "find" });
    setFinding(false);
    if (!ok) return setError(j.error ?? "NSE did not answer");
    setMatches(j.matches ?? []);
  }

  async function link(code: string | null) {
    if (!code) {
      const yes = await confirmDialog({ title: `Remove UCC ${current}?`, message: "The code stays on NSE. No one can place this client's orders from the CRM until a code is linked again.", confirmLabel: "Remove", tone: "danger" });
      if (!yes) return;
    }
    setSaving(code ?? "");
    setError(null);
    const { ok, j } = await post(`/api/investors/${investorId}/nse/ucc`, code ? { action: "link", clientCode: code } : { action: "unlink" });
    setSaving(null);
    if (!ok) return setError(j.error ?? "Could not save");
    toast.success(code ? `UCC ${code} linked` : "UCC removed");
    await onSaved();
    onClose();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{current ? "Change the client's UCC" : "Link the client's UCC"}</DialogTitle>
        </DialogHeader>
        <div className="mt-4 space-y-4 text-sm">
          <Button onClick={find} loading={finding} icon={<Search className="size-4" aria-hidden />}>
            Find it on NSE by PAN
          </Button>
          {matches?.length === 0 && <p className="dash-empty">NSE has no UCC for this PAN under the firm&apos;s member code.</p>}
          {!!matches?.length && (
            <ul className="space-y-2">
              {matches.map((m) => (
                <li key={m.clientCode} className="flex items-center justify-between gap-3 rounded-md bg-secondary/70 px-3 py-2">
                  <div>
                    <div className="font-mono font-medium">{m.clientCode}</div>
                    <div className="text-xs text-muted-foreground">{[m.name, m.holding, m.taxStatus, m.clientType].filter(Boolean).join(" · ")}</div>
                  </div>
                  <Button size="sm" loading={saving === m.clientCode} disabled={m.clientCode === current} onClick={() => link(m.clientCode)}>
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
                <Button disabled={!typed} loading={!!typed && saving === typed} onClick={() => link(typed)}>
                  Link
                </Button>
              </div>
            )}
          </Field>
          {error && <p className="text-destructive" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          {current && (
            <Button variant="ghost" className="sm:mr-auto" loading={saving === ""} onClick={() => link(null)}>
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

const LIMITS = [25_000, 50_000, 100_000, 200_000];
const MAX_LIMIT = 1_00_00_000;

function plusYears(iso: string, years: number) {
  const [y, m, d] = iso.split("-");
  return `${Number(y) + years}-${m}-${m === "02" && d === "29" ? "28" : d}`;
}

export function MandateDialog({
  investorId,
  onClose,
  onSaved,
  onRegistered,
}: {
  investorId: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  /** Registered: an e-NACH one goes on to its link, a paper one to the signed form. */
  onRegistered: (m: Mandate) => void;
}) {
  const toast = useToast();
  const name = useId();
  const today = todayIso();
  const nse = useNseBanks(investorId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState({ amount: "", mandateType: "E" as "E" | "X", startDate: today, endDate: plusYears(today, 30), bank: null as string | null, accountNo: "", accountType: "SB" as "SB" | "CB" | "NE" | "NO", ifsc: "" });
  const dflt = nse?.banks.find((b) => b.isDefault) ?? nse?.banks[0];
  const bank = f.bank ?? (nse ? (dflt ? String(dflt.index) : "typed") : "");
  const typed = bank === "typed";
  const nro = typed ? f.accountType === "NO" : /NRO|^NO$/i.test(nse?.banks.find((b) => String(b.index) === bank)?.accountType ?? "");
  const limit = Number(f.amount);
  const problem = !(limit > 0)
    ? null
    : limit > MAX_LIMIT
      ? "NSE takes a mandate of ₹1 crore at most."
      : f.mandateType === "E" && nro
        ? "e-NACH does not work on an NRO account. Use a paper mandate."
        : f.endDate > plusYears(f.startDate, 40)
          ? "A mandate can run 40 years at most."
          : null;
  const ready = limit > 0 && !!bank && !problem && (!typed || (!!f.accountNo && !!f.ifsc));

  async function save() {
    setSaving(true);
    setError(null);
    const { ok, j } = await post(`/api/investors/${investorId}/nse/mandates`, {
      amount: limit,
      mandateType: f.mandateType,
      startDate: f.startDate,
      endDate: f.endDate,
      bankIndex: typed ? null : Number(bank),
      accountNo: typed ? f.accountNo : null,
      accountType: typed ? f.accountType : undefined,
      ifsc: typed ? f.ifsc : null,
    });
    if (!ok) {
      setSaving(false);
      return setError(j.error ?? "Could not register the mandate");
    }
    const m = j.mandate as Mandate;
    if (m.status === "failed") {
      setSaving(false);
      setError(`NSE did not register it: ${m.remark ?? "rejected"}`);
      return void onSaved();
    }
    await onSaved();
    onClose();
    if (m.mandateId) {
      toast.success(`Mandate ${m.mandateId} registered`);
      onRegistered(m);
    } else toast.info("Sent to NSE. Use Check status in a few minutes to see it.");
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Set up a mandate</DialogTitle>
        </DialogHeader>
        <div className="mt-4 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
          <Field label="Largest single debit" required className="sm:col-span-2" hint="Every SIP on this mandate must be below it" error={problem}>
            {(id, d) => <MoneyInput id={id} describedBy={d} value={f.amount} onChange={(v) => setF({ ...f, amount: v })} presets={amounts(LIMITS)} />}
          </Field>
          <Field label="Bank" className="sm:col-span-2" hint={nse?.error ?? undefined}>
            {(id, d) =>
              !nse ? (
                <div className="h-9 animate-pulse rounded-md bg-secondary/60" aria-label="Reading the client's banks from NSE" />
              ) : (
                <select id={id} aria-describedby={d} className="input-base w-full" value={bank} onChange={(e) => setF({ ...f, bank: e.target.value })}>
                  {nse.banks.map((b) => (
                    <option key={b.index} value={String(b.index)}>
                      {bankText(b)}
                    </option>
                  ))}
                  <option value="typed">Another account…</option>
                </select>
              )
            }
          </Field>
          {typed && (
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
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-sm font-medium">How the client approves</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(
                [
                  ["E", "Online (e-NACH)", "About 5 working days with the bank", Smartphone],
                  ["X", "Signed paper form", "About 20 working days with the bank", ScrollText],
                ] as Array<["E" | "X", string, string, LucideIcon]>
              ).map(([v, label, help, Icon]) => (
                <label key={v} className="nse-choice">
                  <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{label}</span>
                    <span className="text-xs text-muted-foreground">{help}</span>
                  </span>
                  <input type="radio" name={name} className="mt-0.5" checked={f.mandateType === v} onChange={() => setF({ ...f, mandateType: v })} />
                </label>
              ))}
            </div>
          </fieldset>
          <Field label="From" required>
            {(id) => <DateField id={id} className="input-base w-full" value={f.startDate} min={today} onChange={(e) => setF({ ...f, startDate: e.target.value })} />}
          </Field>
          <Field label="Until" required>
            {(id) => <DateField id={id} className="input-base w-full" value={f.endDate} min={f.startDate} max={plusYears(f.startDate, 40)} onChange={(e) => setF({ ...f, endDate: e.target.value })} />}
          </Field>
          {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 sm:col-span-2" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} disabled={!ready} onClick={save}>
            Register on NSE
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Pay through NSE ────────────────────────────────────────────────────────

type Mode = "NETBANKING" | "UPI" | "MANDATE" | "NEFT" | "RTGS" | "CHEQUE";
const MODES: Array<[Mode, string, string, LucideIcon]> = [
  ["NETBANKING", "Net banking", "On NSE's link", Landmark],
  ["UPI", "UPI", "A request in their UPI app", Smartphone],
  ["MANDATE", "Mandate", "Debited from an approved mandate", Repeat],
  ["NEFT", "NEFT", "Already transferred; needs the UTR", Banknote],
  ["RTGS", "RTGS", "Already transferred; needs the UTR", Banknote],
  ["CHEQUE", "Cheque", "Given to NSE", ScrollText],
];

export function PayDialog({
  investorId,
  orders,
  others,
  mandates,
  justPlaced,
  onClose,
  onSaved,
  onLink,
}: {
  investorId: string;
  /** The orders being paid; the first is the one the payment is sent from. */
  orders: Order[];
  /** The client's other unpaid purchases, which may join this payment. */
  others: Order[];
  /** Approved ones. */
  mandates: Mandate[];
  justPlaced?: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
  /** NSE gave a link the client must open. */
  onLink: (o: Order) => void;
}) {
  const toast = useToast();
  const name = useId();
  const nse = useNseBanks(investorId);
  const order = orders[0];
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [extra, setExtra] = useState<string[]>([]);
  const paying = [...orders, ...others.filter((o) => extra.includes(o.id))];
  const total = paying.reduce((a, o) => a + Number(o.amount ?? 0), 0);
  // NSE compares the limit with each order, not with the basket.
  const largest = paying.reduce((a, o) => Math.max(a, Number(o.amount ?? 0)), 0);
  const covering = mandates.filter((m) => Number(m.amount) >= largest);
  const [f, setF] = useState({ mode: (covering.length ? "MANDATE" : "NETBANKING") as Mode, bank: null as string | null, vpa: "", utr: "", chequeNo: "", chequeDate: todayIso(), mandateId: covering[0]?.mandateId ?? "" });
  const dflt = nse?.banks.find((b) => b.isDefault) ?? nse?.banks[0];
  const bank = f.bank ?? (dflt ? String(dflt.index) : "");
  const needsBank = f.mode === "UPI" || f.mode === "NETBANKING" || f.mode === "CHEQUE";
  const mandateId = covering.some((m) => m.mandateId === f.mandateId) ? f.mandateId : covering[0]?.mandateId ?? "";
  const ready =
    (!needsBank || !!bank) && (f.mode !== "MANDATE" || !!mandateId) && (f.mode !== "UPI" || /^[^@\s]+@[^@\s]+$/.test(f.vpa)) && ((f.mode !== "NEFT" && f.mode !== "RTGS") || !!f.utr) && (f.mode !== "CHEQUE" || !!f.chequeNo);

  async function pay() {
    setSaving(true);
    setError(null);
    const { ok, j } = await post(`/api/nse/orders/${order.id}`, {
      action: "pay",
      mode: f.mode,
      bankIndex: needsBank && bank ? Number(bank) : null,
      vpa: f.mode === "UPI" ? f.vpa : null,
      utr: f.mode === "NEFT" || f.mode === "RTGS" ? f.utr : null,
      chequeNo: f.mode === "CHEQUE" ? f.chequeNo : null,
      chequeDate: f.mode === "CHEQUE" ? f.chequeDate : null,
      mandateId: f.mode === "MANDATE" ? mandateId : null,
      alsoOrderIds: paying.slice(1).map((o) => o.id),
    });
    // Still busy until the dialog closes: a second click would send the payment twice.
    if (!ok) {
      setSaving(false);
      return setError(j.error ?? "NSE did not take the payment");
    }
    const o = j.order as Order;
    await onSaved();
    onClose();
    if (o.paymentLink) onLink(o);
    else toast.success(f.mode === "UPI" ? "Request sent. The client approves it in their UPI app." : "Sent to NSE. The status check confirms the money.");
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent onOpenAutoFocus={focusChosen} onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{justPlaced ? "Placed on NSE. How will the client pay?" : "How will the client pay?"}</DialogTitle>
        </DialogHeader>
        <div className="nse-total mt-4 text-sm">
          <div className="min-w-0">
            <div className="font-medium">{paying.length > 1 ? `${paying.length} orders, one payment` : <SchemeName name={order.schemeName ?? order.schemeCode ?? ""} />}</div>
            {order.exchangeRef && paying.length === 1 && <div className="text-xs text-muted-foreground">NSE no. {order.exchangeRef}</div>}
          </div>
          <div className="nse-total-value">{rupees(total)}</div>
        </div>
        <ul className="mt-2 divide-y rounded-md bg-secondary/60 px-3 text-sm empty:hidden">
          {paying.length > 1 &&
            orders.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0 truncate">{o.schemeName ?? o.schemeCode}</span>
                <span className="shrink-0 tabular-nums">{rupees(o.amount)}</span>
              </li>
            ))}
          {others.map((o) => (
            <li key={o.id} className="py-2">
              <label className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2">
                  <input type="checkbox" checked={extra.includes(o.id)} onChange={(e) => setExtra((x) => (e.target.checked ? [...x, o.id] : x.filter((y) => y !== o.id)))} />
                  <span className="truncate">Also pay {o.schemeName ?? o.schemeCode}</span>
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">{rupees(o.amount)}</span>
              </label>
            </li>
          ))}
        </ul>
        <div className="mt-4 space-y-4 text-sm">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="How the client pays">
            {MODES.map(([v, label, help, Icon]) => {
              const off = v === "MANDATE" && !covering.length;
              return (
                <label key={v} className="nse-choice">
                  <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{label}</span>
                    <span className="text-xs text-muted-foreground">{off ? (mandates.length ? "No mandate covers this amount" : "No approved mandate") : help}</span>
                  </span>
                  <input type="radio" name={name} className="mt-0.5" checked={f.mode === v} disabled={off} onChange={() => setF({ ...f, mode: v })} />
                </label>
              );
            })}
          </div>
          {needsBank && (
            <Field label="From bank" hint={nse && !nse.banks.length ? nse.error ?? "NSE has no bank for this client" : undefined}>
              {(id, d) =>
                !nse ? (
                  <div className="h-9 animate-pulse rounded-md bg-secondary/60" aria-label="Reading the client's banks from NSE" />
                ) : (
                  <select id={id} aria-describedby={d} className="input-base w-full" value={bank} onChange={(e) => setF({ ...f, bank: e.target.value })}>
                    {nse.banks.map((b) => (
                      <option key={b.index} value={String(b.index)}>
                        {bankText(b)}
                      </option>
                    ))}
                  </select>
                )
              }
            </Field>
          )}
          {f.mode === "UPI" && (
            <Field label="Client's UPI ID" required>
              {(id) => <input id={id} className="input-base w-full" placeholder="name@bank" value={f.vpa} onChange={(e) => setF({ ...f, vpa: e.target.value.trim() })} autoComplete="off" />}
            </Field>
          )}
          {(f.mode === "NEFT" || f.mode === "RTGS") && (
            <Field label="UTR number" required>
              {(id) => <input id={id} className="input-base w-full font-mono" value={f.utr} onChange={(e) => setF({ ...f, utr: e.target.value.trim().toUpperCase() })} autoComplete="off" />}
            </Field>
          )}
          {f.mode === "CHEQUE" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Cheque number" required>
                {(id) => <input id={id} inputMode="numeric" className="input-base w-full font-mono" value={f.chequeNo} onChange={(e) => setF({ ...f, chequeNo: e.target.value.replace(/[^0-9]/g, "") })} />}
              </Field>
              <Field label="Cheque date" required>
                {(id) => <DateField id={id} className="input-base w-full" value={f.chequeDate} onChange={(e) => setF({ ...f, chequeDate: e.target.value })} />}
              </Field>
            </div>
          )}
          {f.mode === "MANDATE" && (
            <Field label="Mandate" required>
              {(id) => (
                <select id={id} className="input-base w-full" value={mandateId} onChange={(e) => setF({ ...f, mandateId: e.target.value })}>
                  {covering.map((m) => (
                    <option key={m.id} value={m.mandateId ?? ""}>
                      {mandateLabel(m)} · up to {rupees(m.amount)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {justPlaced ? "Later" : "Cancel"}
          </Button>
          <Button variant="primary" loading={saving} disabled={!ready} onClick={pay}>
            {f.mode === "UPI" ? "Send the request" : f.mode === "NETBANKING" || f.mode === "MANDATE" ? "Get the client's link" : "Send to NSE"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
