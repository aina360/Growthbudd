"use client";

/**
 * The client's own NSE orders (client login): approve or pay an order on
 * NSE's page, and place one — invest once, start a SIP, withdraw. NSE's page
 * asks for the one-time password; nothing is invested on this page alone.
 */
import { useEffect, useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { formatDate } from "@/lib/format";
import { Landmark, Repeat, Search, Smartphone, type LucideIcon } from "lucide-react";
import { JourneyBar, KindIcon, MoneyInput, SchemeName, amounts, post, rupees } from "@/components/nse/nse-ui";
import { orderJourney } from "@/lib/nse/journey";
import { sipRuleErrors, type SipRule } from "@/lib/nse/sip-rules";
import {
  CLIENT_NSE_KIND_LABEL,
  clientSipDays,
  executionOnlyText,
  firstSipDate,
  suitabilityWarning,
  type ClientNseKind,
} from "@/lib/client-portal/nse-core";
import type { ClientHolding, ClientMandate } from "@/lib/client-portal/nse";

type PayMode = "NETBANKING" | "UPI" | "MANDATE";

/** Go to NSE's page in this tab: a pop-up after a network call is blocked on most phones. */
function goToNse(link: string) {
  window.location.assign(link);
}

function PayChoice({ mandates, amount, value, onChange }: { mandates: ClientMandate[]; amount: number; value: { mode: PayMode; vpa: string; mandateId: string }; onChange: (v: { mode: PayMode; vpa: string; mandateId: string }) => void }) {
  const name = useId();
  const covering = mandates.filter((m) => m.amount >= amount);
  const modes: Array<[PayMode, string, string, LucideIcon]> = [
    ["NETBANKING", "Net banking", "On NSE's page", Landmark],
    ["UPI", "UPI", "In your UPI app", Smartphone],
    ...(covering.length ? [["MANDATE", "Bank mandate", "Debited for you", Repeat] as [PayMode, string, string, LucideIcon]] : []),
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <fieldset className="sm:col-span-2">
        <legend className="mb-1.5 text-sm font-medium">Pay by</legend>
        <div className={`grid gap-2 ${modes.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
          {modes.map(([v, label, help, Icon]) => (
            <label key={v} className="nse-choice">
              <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{label}</span>
                <span className="text-xs text-muted-foreground">{help}</span>
              </span>
              <input
                type="radio"
                name={name}
                className="mt-0.5"
                checked={value.mode === v}
                onChange={() => onChange({ ...value, mode: v, mandateId: v === "MANDATE" && !covering.some((m) => m.mandateId === value.mandateId) ? covering[0].mandateId : value.mandateId })}
              />
            </label>
          ))}
        </div>
      </fieldset>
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
                  {m.bank ?? m.mandateId} · up to {rupees(m.amount)}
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
    setPaying(false);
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

type Scheme = { schemeCode: string; schemeName: string; category: string | null; minPurchase: number | null; sipRules: SipRule[] | null };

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
          <div className="font-medium">
            <SchemeName name={value.schemeName} />
          </div>
          {value.category && <div className="text-xs text-muted-foreground">{value.category}</div>}
        </div>
        <Button size="sm" variant="ghost" onClick={() => onPick(null)}>
          Change
        </Button>
      </div>
    );
  return (
    <div className="space-y-1">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input type="search" className="input-base w-full pl-9" placeholder="Type the fund's name" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" aria-label="Search funds" />
      </div>
      {loading && <p className="text-xs text-muted-foreground">Searching…</p>}
      {list.length > 0 && (
        <ul className="max-h-64 divide-y overflow-y-auto rounded-md border text-sm">
          {list.map((s) => (
            <li key={s.schemeCode}>
              <button type="button" className="w-full px-3 py-2 text-left hover:bg-secondary" onClick={() => onPick(s)}>
                <div>
                  <SchemeName name={s.schemeName} />
                </div>
                <div className="text-xs text-muted-foreground">{[s.category, s.minPurchase ? `from ${rupees(s.minPurchase)}` : null].filter(Boolean).join(" · ")}</div>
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
  physical,
  today,
}: {
  kinds: ClientNseKind[];
  startKind: ClientNseKind;
  mandates: ClientMandate[];
  holdings: ClientHolding[];
  risk: { profile: string | null; provisional: boolean };
  firmName: string;
  maxAmount: number;
  physical: boolean;
  today: string;
}) {
  const [kind, setKind] = useState<ClientNseKind>(kinds.includes(startKind) ? startKind : kinds[0]);
  const [scheme, setScheme] = useState<Scheme | null>(null);
  const [amount, setAmount] = useState("");
  const [pay, setPay] = useState({ mode: "NETBANKING" as PayMode, vpa: "", mandateId: mandates[0]?.mandateId ?? "" });
  const [sipDay, setSipDay] = useState<number>(10);
  const [years, setYears] = useState("10");
  const [mandateId, setMandateId] = useState(mandates[0]?.mandateId ?? "");
  const withdrawable = holdings.filter((h) => h.nseSchemeCode);
  const [holdingKey, setHoldingKey] = useState(withdrawable[0]?.key ?? "");
  const [allUnits, setAllUnits] = useState(false);
  const holdingName = useId();
  const [step, setStep] = useState<"details" | "review" | "done">("details");
  const [declared, setDeclared] = useState(false);
  const [riskAck, setRiskAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ status: string; link: string | null; error: string | null } | null>(null);

  const amt = Number(amount);
  const sip = clientSipDays(scheme?.sipRules, physical);
  // The fund may not run on the day picked before it was chosen.
  const day = sip.days.includes(sipDay) ? sipDay : sip.days.find((d) => d > sipDay) ?? sip.days[0];
  const startDate = firstSipDate(today, day);
  const holding = withdrawable.find((h) => h.key === holdingKey) ?? null;
  const warning = kind !== "redemption" && scheme ? suitabilityWarning(risk.profile, risk.provisional, scheme.category) : null;
  const sipMandates = mandates.filter((m) => !(amt > 0) || m.amount >= amt);

  const problem = useMemo(() => {
    if (kind === "redemption") {
      if (!holding) return "Pick a holding.";
      if (!allUnits && !(amt > 0)) return "Enter the amount.";
      const v = allUnits ? holding.value ?? 0 : amt;
      if (v > maxAmount) return `Withdrawals above ${rupees(maxAmount)} go through your relationship manager.`;
      if (!allUnits && holding.value != null && amt > holding.value) return "That is more than this holding is worth.";
      return null;
    }
    if (!scheme) return "Pick a fund.";
    if (!(amt > 0)) return "Enter the amount.";
    if (amt > maxAmount) return `Orders above ${rupees(maxAmount)} go through your relationship manager.`;
    if (scheme.minPurchase && kind === "purchase" && amt < scheme.minPurchase) return `The minimum for this fund is ${rupees(scheme.minPurchase)}.`;
    if (kind === "xsip") {
      const m = mandates.find((x) => x.mandateId === mandateId);
      if (!m) return "Pick a bank mandate.";
      if (m.amount < amt) return `This mandate allows ${rupees(m.amount)} at most.`;
      const rule = sipRuleErrors(scheme.sipRules, { frequency: "MONTHLY", startDate, amount: amt, installments: Number(years) * 12, physical })[0];
      if (rule) return rule;
    }
    if (kind === "purchase" && pay.mode === "UPI" && !pay.vpa) return "Enter your UPI ID.";
    return null;
  }, [kind, holding, allUnits, amt, maxAmount, scheme, mandateId, mandates, pay, startDate, years, physical]);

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
            ...(allUnits && holding?.value ? [["Worth about", rupees(holding.value)] as [string, string]] : []),
            ["Paid into", "Your bank account registered with NSE"],
          ]
        : kind === "xsip"
          ? [
              ["Fund", scheme!.schemeName],
              ["From", `${formatDate(startDate)} for ${years} years`],
              ["Debited by", mandates.find((m) => m.mandateId === mandateId)?.bank ?? mandateId],
            ]
          : [
              ["Fund", scheme!.schemeName],
              ["Pay by", pay.mode === "NETBANKING" ? "Net banking" : pay.mode === "UPI" ? `UPI (${pay.vpa})` : "Bank mandate"],
            ];
    return (
      <div className="space-y-4 text-sm">
        <div className="nse-total">
          <div className="flex items-center gap-3">
            <KindIcon kind={kind} />
            <div>
              <div className="font-medium">{CLIENT_NSE_KIND_LABEL[kind]}</div>
              <div className="text-xs text-muted-foreground">{kind === "xsip" ? "Every month" : "One time"}</div>
            </div>
          </div>
          <div className="nse-total-value">{kind === "redemption" && allUnits ? "All units" : rupees(amt)}</div>
        </div>
        <dl className="divide-y rounded-md bg-secondary/60 px-3">
          {lines.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 py-2">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="text-right font-medium">{v}</dd>
            </div>
          ))}
        </dl>
        <div className="nse-list">
          <JourneyBar steps={orderJourney({ kind, status: "submitting", exchangeRef: null }).steps} />
        </div>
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
    <div className="nse-list space-y-4 text-sm">
      {kinds.length > 1 && (
        <div className="nse-quick nse-quick-few" role="group" aria-label="Order type">
          {kinds.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => {
                setKind(k);
                setScheme(null);
                setErr(null);
              }}
            >
              <KindIcon kind={k} />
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
            <fieldset className="sm:col-span-2">
              <legend className="mb-1.5 text-sm font-medium">From</legend>
              <div className="grid max-h-80 gap-2 overflow-y-auto">
                {withdrawable.map((h) => (
                  <label key={h.key} className="nse-choice">
                    <input type="radio" name={holdingName} className="mt-0.5" checked={holdingKey === h.key} onChange={() => setHoldingKey(h.key)} />
                    <span className="min-w-0 flex-1">
                      <span className="block">
                        <SchemeName name={h.schemeName} />
                      </span>
                      <span className="text-xs text-muted-foreground">Folio {h.folioNo}</span>
                    </span>
                    {h.value != null && <span className="font-medium tabular-nums">{rupees(h.value)}</span>}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex items-center gap-2 sm:col-span-2">
              <input type="checkbox" checked={allUnits} onChange={(e) => setAllUnits(e.target.checked)} />
              Withdraw everything in this fund
            </label>
            {!allUnits && (
              <Field label="Amount" required className="sm:col-span-2">
                {(id) => <MoneyInput id={id} value={amount} onChange={setAmount} />}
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
            <Field className="sm:col-span-2" label={kind === "xsip" ? "Every month" : "Amount"} required hint={kind === "xsip" ? (sip.min ? `From ${rupees(sip.min)}` : undefined) : scheme?.minPurchase ? `From ${rupees(scheme.minPurchase)}` : undefined}>
              {(id, d) => (
                <MoneyInput
                  id={id}
                  describedBy={d}
                  value={amount}
                  onChange={setAmount}
                  presets={amounts(kind === "xsip" ? [1_000, 2_500, 5_000, 10_000] : [5_000, 10_000, 25_000, 50_000], (kind === "xsip" ? sip.min : scheme?.minPurchase) ?? 0).filter((p) => p.value <= maxAmount)}
                />
              )}
            </Field>
            {kind === "xsip" && (
              <>
                <Field label="Day of the month" hint={`First debit ${formatDate(startDate)}`}>
                  {(id, desc) => (
                    <select id={id} aria-describedby={desc} className="input-base w-full" value={day} onChange={(e) => setSipDay(Number(e.target.value))}>
                      {sip.days.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  )}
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
                          {m.bank ?? m.mandateId} · up to {rupees(m.amount)}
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
      {warning && <p className="rounded-md bg-warning/5 p-2 text-warning-foreground">{warning}</p>}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{problem ?? ""}</span>
        <Button variant="primary" disabled={!!problem} onClick={() => setStep("review")}>
          Review
        </Button>
      </div>
    </div>
  );
}
