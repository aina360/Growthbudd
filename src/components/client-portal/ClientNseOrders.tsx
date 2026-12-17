"use client";

/**
 * The client's own NSE orders (client login): approve or pay an order on
 * NSE's page, and place one — invest once, start a SIP, withdraw. NSE's page
 * asks for the one-time password; nothing is invested on this page alone.
 */
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { DateField } from "@/components/ui/DateField";
import { formatDate, formatMoney } from "@/lib/format";
import {
  CLIENT_NSE_KIND_LABEL,
  SIP_DAYS,
  executionOnlyText,
  firstSipDate,
  suitabilityWarning,
  type ClientNseKind,
} from "@/lib/client-portal/nse-core";
import type { ClientHolding, ClientMandate } from "@/lib/client-portal/nse";

type PayMode = "NETBANKING" | "UPI" | "MANDATE";

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, j };
}

/** Go to NSE's page in this tab: a pop-up after a network call is blocked on most phones. */
function goToNse(link: string) {
  window.location.assign(link);
}

function PayChoice({ mandates, amount, value, onChange }: { mandates: ClientMandate[]; amount: number; value: { mode: PayMode; vpa: string; mandateId: string }; onChange: (v: { mode: PayMode; vpa: string; mandateId: string }) => void }) {
  const covering = mandates.filter((m) => m.amount >= amount);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Pay by">
        {(id) => (
          <select id={id} className="input-base w-full" value={value.mode} onChange={(e) => onChange({ ...value, mode: e.target.value as PayMode })}>
            <option value="NETBANKING">Net banking</option>
            <option value="UPI">UPI</option>
            {covering.length > 0 && <option value="MANDATE">Bank mandate</option>}
          </select>
        )}
      </Field>
      {value.mode === "UPI" && (
        <Field label="Your UPI ID" required hint="A request goes to your UPI app">
          {(id, d) => <input id={id} aria-describedby={d} className="input-base w-full" placeholder="name@bank" value={value.vpa} onChange={(e) => onChange({ ...value, vpa: e.target.value.trim() })} />}
        </Field>
      )}
      {value.mode === "MANDATE" && (
        <Field label="Mandate">
          {(id) => (
            <select id={id} className="input-base w-full" value={value.mandateId} onChange={(e) => onChange({ ...value, mandateId: e.target.value })}>
              {covering.map((m) => (
                <option key={m.mandateId} value={m.mandateId}>
                  {m.bank ?? m.mandateId} · up to {formatMoney(m.amount)}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </div>
  );
}

/** "Approve on NSE" / "Choose how to pay" on an order waiting for the client. */
export function OrderAction({ orderId, action, amount, mandates }: { orderId: string; action: "approve" | "pay"; amount: number; mandates: ClientMandate[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [pay, setPay] = useState({ mode: "NETBANKING" as PayMode, vpa: "", mandateId: mandates.find((m) => m.amount >= amount)?.mandateId ?? "" });

  async function approve() {
    setBusy(true);
    setErr(null);
    const { ok, j } = await post(`/api/client/nse/orders/${orderId}`, { action: "link" });
    setBusy(false);
    if (!ok || !j.link) return setErr(j.error ?? "NSE has no page for this order now.");
    goToNse(j.link);
  }
  async function choosePay() {
    setBusy(true);
    setErr(null);
    const { ok, j } = await post(`/api/client/nse/orders/${orderId}`, { action: "pay", payMode: pay.mode, vpa: pay.vpa || null, mandateId: pay.mandateId || null });
    setBusy(false);
    if (!ok) return setErr(j.error ?? "NSE did not take the payment.");
    if (j.link) return goToNse(j.link);
    router.refresh();
  }

  if (action === "pay" && paying)
    return (
      <div className="w-full space-y-2 pt-2">
        <PayChoice mandates={mandates} amount={amount} value={pay} onChange={setPay} />
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setPaying(false)}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" loading={busy} disabled={pay.mode === "UPI" && !pay.vpa} onClick={choosePay}>
            Continue to NSE
          </Button>
        </div>
        {err && <p className="text-sm text-destructive" role="alert">{err}</p>}
      </div>
    );
  return (
    <div className="flex flex-col items-end gap-1">
      <Button size="sm" variant="primary" loading={busy} onClick={action === "approve" ? approve : () => setPaying(true)}>
        {action === "approve" ? "Approve on NSE" : "Choose how to pay"}
      </Button>
      {err && <p className="text-xs text-destructive" role="alert">{err}</p>}
    </div>
  );
}

type Scheme = { schemeCode: string; schemeName: string; category: string | null; minPurchase: number | null };

function SchemeSearch({ purpose, value, onPick }: { purpose: "purchase" | "sip"; value: Scheme | null; onPick: (s: Scheme | null) => void }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<Scheme[]>([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (value || q.trim().length < 3) {
      setList([]);
      return;
    }
    const t = setTimeout(async () => {
      setLoading(true);
      const res = await fetch(`/api/client/nse/schemes?for=${purpose}&q=${encodeURIComponent(q.trim())}`, { cache: "no-store" });
      const j = await res.json().catch(() => ({}));
      setList(res.ok ? j.schemes ?? [] : []);
      setLoading(false);
    }, 300);
    return () => clearTimeout(t);
  }, [q, purpose, value]);

  if (value)
    return (
      <div className="flex items-start justify-between gap-2 rounded-md bg-secondary/70 px-3 py-2 text-sm">
        <div>
          <div className="font-medium">{value.schemeName}</div>
          {value.category && <div className="text-xs text-muted-foreground">{value.category}</div>}
        </div>
        <Button size="sm" variant="ghost" onClick={() => onPick(null)}>
          Change
        </Button>
      </div>
    );
  return (
    <div className="space-y-1">
      <input className="input-base w-full" placeholder="Type the fund's name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search funds" />
      {loading && <p className="text-xs text-muted-foreground">Searching…</p>}
      {list.length > 0 && (
        <ul className="max-h-64 divide-y overflow-y-auto rounded-md border text-sm">
          {list.map((s) => (
            <li key={s.schemeCode}>
              <button type="button" className="w-full px-3 py-2 text-left hover:bg-secondary" onClick={() => onPick(s)}>
                <div>{s.schemeName}</div>
                <div className="text-xs text-muted-foreground">{[s.category, s.minPurchase ? `from ${formatMoney(s.minPurchase)}` : null].filter(Boolean).join(" · ")}</div>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!loading && q.trim().length >= 3 && list.length === 0 && <p className="text-xs text-muted-foreground">No fund by that name in the list.</p>}
    </div>
  );
}

export function ClientOrderForm({
  kinds,
  startKind,
  mandates,
  holdings,
  risk,
  firmName,
  maxAmount,
  today,
}: {
  kinds: ClientNseKind[];
  startKind: ClientNseKind;
  mandates: ClientMandate[];
  holdings: ClientHolding[];
  risk: { profile: string | null; provisional: boolean };
  firmName: string;
  maxAmount: number;
  today: string;
}) {
  const [kind, setKind] = useState<ClientNseKind>(kinds.includes(startKind) ? startKind : kinds[0]);
  const [scheme, setScheme] = useState<Scheme | null>(null);
  const [amount, setAmount] = useState("");
  const [pay, setPay] = useState({ mode: "NETBANKING" as PayMode, vpa: "", mandateId: mandates[0]?.mandateId ?? "" });
  const [sipDay, setSipDay] = useState<number>(10);
  const [startDate, setStartDate] = useState(firstSipDate(today, 10));
  const [years, setYears] = useState("10");
  const [mandateId, setMandateId] = useState(mandates[0]?.mandateId ?? "");
  const withdrawable = holdings.filter((h) => h.nseSchemeCode);
  const [holdingKey, setHoldingKey] = useState(withdrawable[0]?.key ?? "");
  const [allUnits, setAllUnits] = useState(false);
  const [step, setStep] = useState<"details" | "review" | "done">("details");
  const [declared, setDeclared] = useState(false);
  const [riskAck, setRiskAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ status: string; link: string | null; error: string | null } | null>(null);

  const amt = Number(amount);
  const holding = withdrawable.find((h) => h.key === holdingKey) ?? null;
  const warning = kind !== "redemption" && scheme ? suitabilityWarning(risk.profile, risk.provisional, scheme.category) : null;
  const sipMandates = mandates.filter((m) => !(amt > 0) || m.amount >= amt);

  const problem = useMemo(() => {
    if (kind === "redemption") {
      if (!holding) return "Pick a holding.";
      if (!allUnits && !(amt > 0)) return "Enter the amount.";
      const v = allUnits ? holding.value ?? 0 : amt;
      if (v > maxAmount) return `Withdrawals above ${formatMoney(maxAmount)} go through your relationship manager.`;
      if (!allUnits && holding.value != null && amt > holding.value) return "That is more than this holding is worth.";
      return null;
    }
    if (!scheme) return "Pick a fund.";
    if (!(amt > 0)) return "Enter the amount.";
    if (amt > maxAmount) return `Orders above ${formatMoney(maxAmount)} go through your relationship manager.`;
    if (scheme.minPurchase && kind === "purchase" && amt < scheme.minPurchase) return `The minimum for this fund is ${formatMoney(scheme.minPurchase)}.`;
    if (kind === "xsip" && !mandateId) return "Pick a bank mandate.";
    if (kind === "purchase" && pay.mode === "UPI" && !pay.vpa) return "Enter your UPI ID.";
    return null;
  }, [kind, holding, allUnits, amt, maxAmount, scheme, mandateId, pay]);

  async function submit() {
    setBusy(true);
    setErr(null);
    const base = { declaration: true, riskAck };
    const body =
      kind === "purchase"
        ? { kind, schemeCode: scheme!.schemeCode, amount: amt, payMode: pay.mode, vpa: pay.vpa || null, mandateId: pay.mode === "MANDATE" ? pay.mandateId : null, ...base }
        : kind === "xsip"
          ? { kind, schemeCode: scheme!.schemeCode, amount: amt, startDate, years: Number(years), mandateId, ...base }
          : { kind, holdingKey, amount: allUnits ? null : amt, allUnits, ...base };
    const { ok, j } = await post("/api/client/nse/orders", body);
    setBusy(false);
    if (!ok) return setErr(j.error ?? "The order could not be placed.");
    setResult({ status: j.status, link: j.link ?? null, error: j.error ?? null });
    setStep("done");
  }

  if (step === "done" && result) {
    const placed = result.status === "placed";
    return (
      <div className="space-y-3 text-sm">
        {placed ? (
          <>
            <p className="font-medium">Sent to NSE. One step left: approve it on NSE&apos;s page{kind === "purchase" ? " and pay" : ""}.</p>
            <p className="text-muted-foreground">NSE sends a one-time password to your mobile and email. Until you approve, nothing is invested or withdrawn.</p>
            {result.link ? (
              <Button variant="primary" onClick={() => goToNse(result.link!)}>
                {kind === "purchase" ? "Approve and pay on NSE" : "Approve on NSE"}
              </Button>
            ) : (
              <p className="text-muted-foreground">NSE has also sent you the link by SMS and email. You can open it from Orders at any time.</p>
            )}
          </>
        ) : result.status === "rejected" ? (
          <p className="text-destructive">NSE did not accept the order{result.error ? `: ${result.error}` : "."}</p>
        ) : (
          <p className="text-muted-foreground">NSE has not answered yet. Your order shows under Orders as soon as it does — please do not place it again.</p>
        )}
        <Button variant="ghost" onClick={() => (window.location.href = "/client/orders")}>
          Back to Orders
        </Button>
      </div>
    );
  }

  if (step === "review") {
    const lines: Array<[string, string]> =
      kind === "redemption"
        ? [
            ["Withdraw from", `${holding?.schemeName} · folio ${holding?.folioNo}`],
            ["Amount", allUnits ? `All units${holding?.value ? ` (about ${formatMoney(holding.value)})` : ""}` : formatMoney(amt)],
            ["Paid into", "Your bank account registered with NSE"],
          ]
        : kind === "xsip"
          ? [
              ["Fund", scheme!.schemeName],
              ["Every month", formatMoney(amt)],
              ["From", `${formatDate(startDate)} for ${years} years`],
              ["Debited by", mandates.find((m) => m.mandateId === mandateId)?.bank ?? mandateId],
            ]
          : [
              ["Fund", scheme!.schemeName],
              ["Amount", formatMoney(amt)],
              ["Pay by", pay.mode === "NETBANKING" ? "Net banking" : pay.mode === "UPI" ? `UPI (${pay.vpa})` : "Bank mandate"],
            ];
    return (
      <div className="space-y-4 text-sm">
        <dl className="divide-y rounded-md bg-secondary/60 px-3">
          {lines.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 py-2">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="text-right font-medium">{v}</dd>
            </div>
          ))}
        </dl>
        {warning && (
          <label className="flex items-start gap-2 rounded-md border border-warning/50 bg-warning/5 p-3">
            <input type="checkbox" className="mt-0.5" checked={riskAck} onChange={(e) => setRiskAck(e.target.checked)} />
            <span>
              {warning} I understand and still want to go ahead.
            </span>
          </label>
        )}
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={declared} onChange={(e) => setDeclared(e.target.checked)} />
          <span>{executionOnlyText(firmName)}</span>
        </label>
        <p className="text-xs text-muted-foreground">Mutual fund investments are subject to market risks; read all scheme-related documents carefully.</p>
        {err && <p className="text-destructive" role="alert">{err}</p>}
        <div className="flex justify-between gap-2">
          <Button variant="ghost" onClick={() => setStep("details")}>
            Back
          </Button>
          <Button variant="primary" loading={busy} disabled={!declared || (!!warning && !riskAck)} onClick={submit}>
            Send to NSE
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 text-sm">
      {kinds.length > 1 && (
        <div className="flex gap-1 overflow-x-auto rounded-lg bg-secondary p-1" role="tablist" aria-label="Order type">
          {kinds.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={kind === k}
              className={`whitespace-nowrap rounded-md px-3 py-1.5 ${kind === k ? "bg-card font-medium shadow-sm" : "text-muted-foreground"}`}
              onClick={() => {
                setKind(k);
                setScheme(null);
                setErr(null);
              }}
            >
              {CLIENT_NSE_KIND_LABEL[k]}
            </button>
          ))}
        </div>
      )}

      {kind === "redemption" ? (
        withdrawable.length === 0 ? (
          <p className="text-muted-foreground">None of your holdings can be withdrawn here. Please raise a request and your relationship manager will help.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Holding" className="sm:col-span-2">
              {(id) => (
                <select id={id} className="input-base w-full" value={holdingKey} onChange={(e) => setHoldingKey(e.target.value)}>
                  {withdrawable.map((h) => (
                    <option key={h.key} value={h.key}>
                      {h.schemeName} · folio {h.folioNo}
                      {h.value != null ? ` · ${formatMoney(h.value)}` : ""}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <label className="flex items-center gap-2 sm:col-span-2">
              <input type="checkbox" checked={allUnits} onChange={(e) => setAllUnits(e.target.checked)} />
              Withdraw everything in this fund
            </label>
            {!allUnits && (
              <Field label="Amount (₹)" required>
                {(id) => <input id={id} inputMode="decimal" className="input-base w-full" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />}
              </Field>
            )}
          </div>
        )
      ) : (
        <>
          <Field label="Fund" required>
            {() => <SchemeSearch purpose={kind === "xsip" ? "sip" : "purchase"} value={scheme} onPick={setScheme} />}
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={kind === "xsip" ? "Every month (₹)" : "Amount (₹)"} required>
              {(id) => <input id={id} inputMode="decimal" className="input-base w-full" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />}
            </Field>
            {kind === "xsip" && (
              <>
                <Field label="Day of the month">
                  {(id) => (
                    <select
                      id={id}
                      className="input-base w-full"
                      value={sipDay}
                      onChange={(e) => {
                        const d = Number(e.target.value);
                        setSipDay(d);
                        setStartDate(firstSipDate(today, d));
                      }}
                    >
                      {SIP_DAYS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <Field label="First instalment" hint="NSE checks the fund allows this date">
                  {(id, d) => <DateField id={id} aria-describedby={d} className="input-base w-full" value={startDate} min={firstSipDate(today, 1)} onChange={(e) => setStartDate(e.target.value)} />}
                </Field>
                <Field label="For (years)">
                  {(id) => (
                    <select id={id} className="input-base w-full" value={years} onChange={(e) => setYears(e.target.value)}>
                      {[1, 2, 3, 5, 7, 10, 15, 20, 25, 30].map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <Field label="Bank mandate" required className="sm:col-span-2" hint={mandates.length ? undefined : "You have no approved bank mandate. Please ask your relationship manager to set one up."}>
                  {(id, d) => (
                    <select id={id} aria-describedby={d} className="input-base w-full" value={mandateId} onChange={(e) => setMandateId(e.target.value)} disabled={!mandates.length}>
                      {sipMandates.map((m) => (
                        <option key={m.mandateId} value={m.mandateId}>
                          {m.bank ?? m.mandateId} · up to {formatMoney(m.amount)}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              </>
            )}
          </div>
          {kind === "purchase" && <PayChoice mandates={mandates} amount={amt || 0} value={pay} onChange={setPay} />}
        </>
      )}
      {warning && <p className="rounded-md bg-warning/5 p-2 text-warning">{warning}</p>}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{problem ?? ""}</span>
        <Button variant="primary" disabled={!!problem} onClick={() => setStep("review")}>
          Review
        </Button>
      </div>
    </div>
  );
}
