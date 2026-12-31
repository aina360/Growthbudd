"use client";

/**
 * New order on NSE — buy (one or several funds), SIP, redeem, switch, STP,
 * SWP. Money leaving a fund starts from what the client HOLDS, so the folio
 * and NSE's scheme code are never typed; a SIP offers only the dates, amounts
 * and frequencies NSE's own list allows. Then one review screen, and NSE's
 * answer stays on that screen — a rejected order can be corrected and resent.
 */

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { formatDate } from "@/lib/format";
import { addMonthsIso } from "@/lib/nse/payloads";
import { FREQ_LABEL, PLAN_FREQS, cutOff, instalmentsFor, sipHelp, sipProblem, type PlanFreq } from "@/lib/nse/order-form";
import { orderJourney } from "@/lib/nse/journey";
import { JourneyBar, KindIcon, MoneyInput, SchemeName, amounts, focusChosen, isPlan, post, rupees, todayIso } from "./nse-ui";
import { mandateLabel, type Holding, type Mandate, type Order, type OrderKind, type Scheme } from "./nse-types";

const KINDS: Array<[OrderKind, string]> = [["purchase", "Buy"], ["xsip", "SIP"], ["redemption", "Redeem"], ["switch", "Switch"], ["stp", "STP"], ["swp", "SWP"]];
const decimals = (v: string) => v.replace(/[^\d.]/g, "");

// ─── picking a scheme ───────────────────────────────────────────────────────

function SchemePicker({ purpose, amc, value, held, onPick }: { purpose: "purchase" | "redemption" | "sip"; amc?: string | null; value: Scheme | null; held?: Holding[]; onPick: (s: Scheme | null, from?: Holding) => void }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<Scheme[] | null>(null);
  const [notLoaded, setNotLoaded] = useState<{ error: string | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const search = async (text: string, signal?: AbortSignal) => {
    const res = await fetch(`/api/nse/schemes?for=${purpose}${amc ? `&amc=${encodeURIComponent(amc)}` : ""}&q=${encodeURIComponent(text)}`, { signal, cache: "no-store" }).catch(() => null);
    return res?.ok ? ((await res.json()) as { schemes: Scheme[]; listLoaded?: boolean; lastError?: string | null }) : null;
  };

  useEffect(() => {
    if (value || q.trim().length < 2) {
      setList(null);
      setNotLoaded(null);
      return;
    }
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      const j = await search(q.trim(), ctl.signal);
      if (!j) return;
      setList(j.schemes);
      setNotLoaded(j.schemes.length || j.listLoaded !== false ? null : { error: j.lastError ?? null });
    }, 250);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, purpose, amc, tick, value]);

  async function loadList() {
    setBusy("list");
    const { ok, j } = await post("/api/integrations/nse-mf/schemes", {});
    setBusy(null);
    if (ok) setTick((n) => n + 1);
    else setNotLoaded({ error: j.error ?? "NSE did not send its scheme list" });
  }
  async function pickHeld(h: Holding) {
    setBusy(h.key);
    const j = h.isin ? await search(h.isin) : null;
    setBusy(null);
    if (j?.schemes[0]) onPick(j.schemes[0], h);
    else setQ(h.schemeName.split(/\s+/).slice(0, 4).join(" "));
  }

  if (value)
    return (
      <div className="flex items-center justify-between gap-2 rounded-md bg-secondary/70 py-1.5 pl-3 pr-1.5">
        <div className="min-w-0">
          <div className="font-medium">
            <SchemeName name={value.schemeName} />
          </div>
          <div className="font-mono text-xs text-muted-foreground">{value.schemeCode}</div>
        </div>
        <button type="button" className="btn-icon shrink-0" aria-label={`Change ${value.schemeName}`} onClick={() => onPick(null)}>
          <X className="size-4" aria-hidden />
        </button>
      </div>
    );
  const suggestions = !q && held?.length ? held.filter((h) => h.nseSchemeCode).slice(0, 5) : [];
  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input type="search" className="input-base w-full pl-9" placeholder="Fund name, NSE code or ISIN" aria-label="Search schemes" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      </div>
      {suggestions.length > 0 && (
        <div className="mt-2">
          <div className="mb-1 text-xs text-muted-foreground">Already held</div>
          <ul className="divide-y overflow-hidden rounded-md border">
            {suggestions.map((h) => (
              <li key={h.key}>
                <button type="button" disabled={!!busy} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-secondary disabled:opacity-50" onClick={() => pickHeld(h)}>
                  <span className="min-w-0 truncate">
                    <SchemeName name={h.schemeName} />
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{busy === h.key ? "Opening…" : h.value != null ? rupees(Math.round(h.value)) : ""}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!!list?.length && (
        <ul className="mt-1 max-h-56 overflow-y-auto rounded-md border bg-popover">
          {list.map((s) => (
            <li key={s.schemeCode}>
              <button type="button" className="w-full px-3 py-2 text-left hover:bg-secondary" onClick={() => onPick(s)}>
                <div>
                  <SchemeName name={s.schemeName} />
                </div>
                <div className="text-xs text-muted-foreground">
                  <span className="font-mono">{s.schemeCode}</span>
                  {purpose === "purchase" && Number(s.minPurchase) > 0 && ` · from ${rupees(s.minPurchase)}`}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      {list?.length === 0 && !notLoaded && <p className="mt-1 text-xs text-muted-foreground">{amc ? "No such scheme in this fund house." : "No scheme found."}</p>}
      {notLoaded && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md bg-secondary/70 px-3 py-2 text-xs">
          <span>
            NSE&apos;s scheme list is not loaded yet.
            {notLoaded.error && <span className="text-destructive"> {notLoaded.error}</span>}
          </span>
          <Button size="sm" loading={busy === "list"} icon={<RefreshCw className="size-3.5" aria-hidden />} onClick={loadList}>
            Load from NSE
          </Button>
        </div>
      )}
    </div>
  );
}

function HoldingPicker({ holdings, value, onPick }: { holdings: Holding[]; value: string; onPick: (key: string) => void }) {
  const name = useId();
  return (
    <div className="max-h-60 divide-y overflow-y-auto rounded-md border" role="radiogroup" aria-label="Holding">
      {holdings.map((h) => (
        <label key={h.key} className={`flex items-start gap-2.5 px-3 py-2 ${h.nseSchemeCode ? "cursor-pointer hover:bg-secondary/60" : "opacity-60"} ${value === h.key ? "bg-accent/60" : ""}`}>
          <input type="radio" name={name} className="mt-0.5" checked={value === h.key} disabled={!h.nseSchemeCode} onChange={() => onPick(h.key)} />
          <span className="min-w-0 flex-1">
            <span className="block">
              <SchemeName name={h.schemeName} />
            </span>
            <span className="text-xs text-muted-foreground">
              Folio <span className="font-mono">{h.folioNo}</span>
              {h.nseSchemeCode ? "" : " · not redeemable on NSE"}
            </span>
          </span>
          <span className="shrink-0 text-right tabular-nums">
            <span className="block">{h.value != null ? rupees(Math.round(h.value)) : "—"}</span>
            {h.units != null && <span className="text-xs text-muted-foreground">{h.units.toLocaleString("en-IN", { maximumFractionDigits: 3 })} units</span>}
          </span>
        </label>
      ))}
      <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 hover:bg-secondary/60">
        <input type="radio" name={name} checked={value === "typed"} onChange={() => onPick("typed")} />
        Another folio
      </label>
    </div>
  );
}

// ─── the form ───────────────────────────────────────────────────────────────

type Line = { scheme: Scheme; folioNo: string | null; amount: number };
type Fail = { what: string; why: string };

export function NseOrderDialog({
  investorId,
  startKind = "purchase",
  mandates,
  holdings,
  physical,
  onClose,
  onSaved,
  onPlaced,
  onNeedMandate,
}: {
  investorId: string;
  startKind?: OrderKind;
  /** Approved ones, and those still with the bank (a SIP may start once they clear). */
  mandates: Mandate[];
  holdings: Holding[];
  physical: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
  /** What NSE took: purchases go on to payment, the rest to sharing the link. */
  onPlaced: (orders: Order[]) => void;
  onNeedMandate: () => void;
}) {
  const today = todayIso();
  const [kind, setKind] = useState<OrderKind>(startKind);
  const [step, setStep] = useState<"form" | "review">("form");
  const [scheme, setScheme] = useState<Scheme | null>(null);
  const [toScheme, setToScheme] = useState<Scheme | null>(null);
  const [holdingKey, setHoldingKey] = useState(holdings.find((h) => h.nseSchemeCode)?.key ?? "typed");
  const [cart, setCart] = useState<Line[]>([]);
  const [saving, setSaving] = useState(false);
  /** What came of sending it, when something did not go through. */
  const [result, setResult] = useState<{ fails: Fail[]; unsure: boolean } | null>(null);
  /** Orders NSE has already taken in this dialog; never sent twice. */
  const [doneSoFar, setDoneSoFar] = useState<Order[]>([]);
  const [startTouched, setStartTouched] = useState(false);
  const [f, setF] = useState({
    amount: "",
    folio: "new" as string,
    typedFolio: "",
    by: "amount" as "amount" | "units" | "all",
    units: "",
    frequency: "MONTHLY" as PlanFreq,
    startDate: "",
    years: "5" as string,
    count: "60",
    mandateId: (mandates.find((m) => m.status === "approved") ?? mandates[0])?.mandateId ?? "",
    firstOrderToday: false,
    stepUp: false,
    stepUpAmount: "",
    stepUpFrequency: "annual" as "annual" | "semi-annual",
  });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));

  const outgoing = kind === "redemption" || kind === "switch" || kind === "stp" || kind === "swp";
  const twoSchemes = kind === "switch" || kind === "stp";
  const plan = isPlan(kind);
  const typed = outgoing && (holdingKey === "typed" || !holdings.length);
  const holding = outgoing && !typed ? holdings.find((h) => h.key === holdingKey) ?? null : null;
  const amc = holding?.amcCode ?? (typed ? scheme?.amcCode : null) ?? null;
  const fromCode = holding?.nseSchemeCode ?? scheme?.schemeCode ?? null;
  const fromName = holding?.schemeName ?? scheme?.schemeName ?? null;
  const amount = Number(f.amount);

  // Folios the money can go into: this fund first, then the same fund house.
  const target = twoSchemes ? toScheme : scheme;
  const folios = useMemo(() => {
    if (!target) return [];
    const same = holdings.filter((h) => (h.isin && h.isin === target.isin) || (h.amcCode && h.amcCode === target.amcCode));
    const seen = new Map<string, boolean>();
    for (const h of same) seen.set(h.folioNo, seen.get(h.folioNo) || (!!h.isin && h.isin === target.isin));
    return [...seen].map(([no, sameFund]) => ({ no, sameFund })).sort((a, b) => Number(b.sameFund) - Number(a.sameFund));
  }, [target, holdings]);
  const inFolio = f.folio === "new" ? null : f.folio === "typed" ? f.typedFolio.trim() || null : f.folio;

  const mandate = mandates.find((m) => m.mandateId === f.mandateId) ?? null;
  const help = sipHelp(kind === "xsip" ? scheme?.sipRules : null, {
    frequency: f.frequency,
    physical,
    today,
    mandate: kind === "xsip" && mandate ? { status: mandate.status, type: mandate.mandateType } : null,
    firstOrderToday: f.firstOrderToday,
  });
  const startDate = startTouched && f.startDate ? f.startDate : help.start;
  const count = f.years === "count" ? Number(f.count) : instalmentsFor(f.frequency, Number(f.years));
  const stepUpStart = startDate ? addMonthsIso(startDate, f.stepUpFrequency === "annual" ? 12 : 6) : "";

  const lineProblem = (() => {
    if (!scheme) return "Pick a scheme.";
    if (!(amount > 0)) return "Enter the amount.";
    if (f.folio === "typed" && !inFolio) return "Enter the folio number.";
    const min = Number((inFolio ? scheme.additionalMinPurchase : scheme.minPurchase) ?? 0);
    if (min > 0 && amount < min) return `The minimum ${inFolio ? "additional purchase" : "purchase"} in this scheme is ${rupees(min)}.`;
    return null;
  })();
  const lines: Line[] = [...cart, ...(kind === "purchase" && scheme && !lineProblem ? [{ scheme, folioNo: inFolio, amount }] : [])];
  // A half-filled fund beside a full cart is a mistake to fix, not to drop silently.
  const halfLine = !!scheme || !!f.amount;

  const problem = (() => {
    if (kind === "purchase") return cart.length && !halfLine ? null : lineProblem;
    if (kind === "xsip") {
      if (!scheme) return "Pick a scheme.";
      if (!f.mandateId) return "A SIP needs a mandate.";
      if (f.folio === "typed" && !inFolio) return "Enter the folio number.";
      const p = sipProblem(scheme.sipRules, { frequency: f.frequency, startDate, amount, installments: count, mandateLimit: mandate ? Number(mandate.amount) : null }, help, physical);
      if (p) return p;
      if (f.firstOrderToday && mandate && mandate.status !== "approved") return "The first instalment can be paid today only on an approved mandate.";
      if (f.stepUp && !(Number(f.stepUpAmount) > 0)) return "Enter the yearly increase.";
      return null;
    }
    if (!fromCode) return typed ? "Pick the scheme." : "Pick a holding.";
    if (typed && kind === "redemption" && !f.typedFolio.trim()) return "Enter the folio number.";
    if (twoSchemes && !toScheme) return "Pick the scheme the money goes into.";
    if (twoSchemes && toScheme!.schemeCode === fromCode) return "Pick a different scheme to move into.";
    if (f.by === "amount" && !(amount > 0)) return "Enter the amount.";
    if (f.by === "units" && !(Number(f.units) > 0)) return "Enter the units.";
    if (f.by === "amount" && holding?.value != null && amount > holding.value * 1.02) return `That is more than the holding is worth (${rupees(Math.round(holding.value))}).`;
    if (f.by === "units" && holding?.units != null && Number(f.units) > holding.units) return `The folio holds ${holding.units.toLocaleString("en-IN", { maximumFractionDigits: 3 })} units.`;
    if (plan && !startDate) return "Pick the first date.";
    if (plan && !(count > 0)) return "Enter the number of instalments.";
    return null;
  })();

  function switchKind(k: OrderKind) {
    setKind(k);
    setResult(null);
    setToScheme(null);
    setStartTouched(false);
    const wasOut = outgoing;
    const willOut = k !== "purchase" && k !== "xsip";
    if (wasOut !== willOut) setScheme(null);
    set({ by: "amount", folio: "new", typedFolio: "", firstOrderToday: false });
  }
  function pickScheme(s: Scheme | null, from?: Holding) {
    setScheme(s);
    setStartTouched(false);
    const freqs = kind === "xsip" && s ? sipHelp(s.sipRules, { frequency: f.frequency, physical, today, mandate: null, firstOrderToday: false }).frequencies : null;
    set({ folio: from ? from.folioNo : "new", typedFolio: outgoing ? f.typedFolio : "", ...(freqs && !freqs.includes(f.frequency) ? { frequency: freqs[0] } : {}) });
  }
  function addLine() {
    if (!scheme || lineProblem) return;
    setCart((c) => [...c, { scheme, folioNo: inFolio, amount }]);
    setScheme(null);
    set({ amount: "", folio: "new", typedFolio: "" });
  }

  const outFolio = holding ? holding.folioNo : f.typedFolio.trim() || null;
  const how = { allUnits: f.by === "all", units: f.by === "units" ? Number(f.units) : null, amount: f.by === "amount" ? amount : null };
  function body(): Record<string, unknown> {
    const p = { frequency: f.frequency, startDate, installments: count, firstOrderToday: f.firstOrderToday, folioNo: outFolio, units: how.units, amount: how.amount };
    // Additional when this folio already holds the scheme the money goes into.
    const buySellType = toScheme?.isin && holdings.some((h) => h.isin === toScheme.isin && h.folioNo === outFolio) ? "ADDITIONAL" : "FRESH";
    if (kind === "redemption") return { kind, schemeCode: fromCode, folioNo: outFolio, ...how };
    if (kind === "switch") return { kind, schemeCode: fromCode, toSchemeCode: toScheme!.schemeCode, buySellType, folioNo: outFolio, ...how };
    if (kind === "stp") return { kind, schemeCode: fromCode, toSchemeCode: toScheme!.schemeCode, buySellType, ...p };
    if (kind === "swp") return { kind, schemeCode: fromCode, ...p };
    return {
      kind,
      schemeCode: scheme!.schemeCode,
      amount,
      frequency: f.frequency,
      startDate,
      installments: count,
      mandateId: f.mandateId,
      firstOrderToday: f.firstOrderToday,
      folioNo: inFolio,
      stepUp: f.stepUp ? { amount: Number(f.stepUpAmount), frequency: f.stepUpFrequency, startDate: stepUpStart, endDate: null } : null,
    };
  }

  async function place() {
    setSaving(true);
    setResult(null);
    const placed: Order[] = [];
    const bad: Fail[] = [];
    const left: Line[] = [];
    let noAnswer = false;
    const read = (what: string, r: Awaited<ReturnType<typeof post>>): boolean => {
      const o = r.j.order as Order | undefined;
      if (r.ok && o?.status === "placed") placed.push(o);
      else if (r.ok && o && o.status !== "rejected") noAnswer = true;
      else {
        bad.push({ what, why: r.ok ? o?.error ?? o?.exchangeRemark ?? "NSE rejected it." : r.j.error ?? "NSE did not take it." });
        return false;
      }
      return true;
    };
    try {
      if (kind === "purchase") {
        for (const l of lines) {
          const r = await post(`/api/investors/${investorId}/nse/orders`, { kind, schemeCode: l.scheme.schemeCode, buySellType: l.folioNo ? "ADDITIONAL" : "FRESH", amount: l.amount, folioNo: l.folioNo });
          if (!read(l.scheme.schemeName, r)) left.push(l);
        }
      } else read(fromName ?? scheme?.schemeName ?? "", await post(`/api/investors/${investorId}/nse/orders`, body()));
      await onSaved();
    } catch {
      noAnswer = true;
    }
    // The button stays busy until here: a second click would place the order twice.
    setSaving(false);
    if (!bad.length && !noAnswer) return onPlaced([...doneSoFar, ...placed]);
    if (kind === "purchase") {
      // Keep only what NSE did not take, so sending again never repeats an order.
      setCart(left);
      setScheme(null);
      set({ amount: "", folio: "new", typedFolio: "" });
    }
    setResult({ fails: bad, unsure: noAnswer });
    if (placed.length) setDoneSoFar((d) => [...d, ...placed]);
  }

  const title = kind === "purchase" ? "Buy" : KINDS.find(([k]) => k === kind)![1];
  const howText = f.by === "all" ? "All units" : f.by === "units" ? `${f.units} units` : rupees(amount);
  const schedule = plan ? `${FREQ_LABEL[f.frequency]} from ${formatDate(startDate)}` : "";
  const review: Array<[string, ReactNode]> =
    kind === "purchase"
      ? []
      : kind === "xsip"
        ? [
            ["Scheme", scheme?.schemeName],
            ["Schedule", `${schedule}, ${count} instalments`],
            ["Debited from", mandate ? `${mandateLabel(mandate)} (mandate ${mandate.mandateId})` : `Mandate ${f.mandateId}`],
            ["Folio", inFolio ?? "New folio"],
            ...(f.firstOrderToday ? ([["First instalment", "Today, paid by the client"]] as Array<[string, ReactNode]>) : []),
            ...(f.stepUp ? ([["Step-up", `${rupees(f.stepUpAmount)} ${f.stepUpFrequency === "annual" ? "every year" : "every six months"} from ${formatDate(stepUpStart)}`]] as Array<[string, ReactNode]>) : []),
          ]
        : [
            [twoSchemes ? "From" : "Scheme", fromName],
            ...(twoSchemes ? ([["Into", toScheme?.schemeName]] as Array<[string, ReactNode]>) : []),
            ...(plan ? ([["Schedule", `${schedule}, ${count} instalments`]] as Array<[string, ReactNode]>) : []),
            ["Folio", outFolio ?? "—"],
            ...(kind === "redemption" || kind === "swp" ? ([["Paid into", "The client's default bank on NSE"]] as Array<[string, ReactNode]>) : []),
          ];
  const total = lines.reduce((a, l) => a + l.amount, 0);
  const cut = cutOff(kind, kind === "purchase" ? lines.map((l) => l.scheme.schemeName).find((n) => /liquid|overnight/i.test(n)) ?? null : fromName);

  const min = kind === "xsip" ? help.minAmount ?? 0 : Number((inFolio ? scheme?.additionalMinPurchase : scheme?.minPurchase) ?? 0);
  const presets = outgoing
    ? !plan && holding?.value
      ? [25, 50, 75].map((x) => ({ label: `${x}%`, value: Math.floor((holding.value! * x) / 10_000) * 100 })).filter((x) => x.value > 0)
      : []
    : amounts(kind === "xsip" ? [1_000, 2_500, 5_000, 10_000, 25_000] : [5_000, 10_000, 25_000, 50_000, 1_00_000], min);
  const amountField = (label: string, hint?: string) => (
    <Field label={label} required hint={hint} className="sm:col-span-2">
      {(id, d) => <MoneyInput id={id} describedBy={d} value={f.amount} onChange={(v) => set({ amount: v })} presets={presets} />}
    </Field>
  );
  const allTold = plan && amount > 0 && count > 0 && f.by === "amount" && !f.stepUp ? ` · ${rupees(amount * count)} in all` : "";
  const folioField = target && (
    <Field label="Folio">
      {(id) => (
        <select id={id} className="input-base w-full" value={f.folio} onChange={(e) => set({ folio: e.target.value })}>
          <option value="new">New folio</option>
          {folios.map((x) => (
            <option key={x.no} value={x.no}>
              {x.no}
              {x.sameFund ? " · holds this fund" : " · same fund house"}
            </option>
          ))}
          <option value="typed">Another folio…</option>
        </select>
      )}
    </Field>
  );
  const typedFolioField = (required: boolean) => (
    <Field label="Folio number" required={required} optional={!required}>
      {(id) => <input id={id} className="input-base w-full font-mono" value={f.typedFolio} onChange={(e) => set({ typedFolio: e.target.value.trim() })} autoComplete="off" />}
    </Field>
  );
  const scheduleFields = (
    <>
      <Field label="How often">
        {(id) => (
          <select
            id={id}
            className="input-base w-full"
            value={f.frequency}
            onChange={(e) => {
              setStartTouched(false);
              set({ frequency: e.target.value as PlanFreq });
            }}
          >
            {(kind === "xsip" ? help.frequencies : PLAN_FREQS).map((x) => (
              <option key={x} value={x}>
                {FREQ_LABEL[x]}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label={f.firstOrderToday ? "Second instalment" : "First instalment"} required hint={help.datesHint ?? undefined}>
        {(id, d) => (
          <DateField
            id={id}
            aria-describedby={d}
            className="input-base w-full"
            value={startDate}
            min={help.earliest}
            onChange={(e) => {
              setStartTouched(true);
              set({ startDate: e.target.value });
            }}
          />
        )}
      </Field>
      <Field label="For" hint={f.years === "count" ? undefined : `${count} instalments${allTold}`}>
        {(id, d) => (
          <select id={id} aria-describedby={d} className="input-base w-full" value={f.years} onChange={(e) => set({ years: e.target.value })}>
            {[1, 2, 3, 5, 10, 15, 20, 25, 30].map((y) => (
              <option key={y} value={String(y)}>
                {y} year{y > 1 ? "s" : ""}
              </option>
            ))}
            <option value="count">A number of instalments</option>
          </select>
        )}
      </Field>
      {f.years === "count" && (
        <Field label="Instalments" required>
          {(id) => <input id={id} inputMode="numeric" className="input-base w-full tabular-nums" value={f.count} onChange={(e) => set({ count: e.target.value.replace(/[^0-9]/g, "") })} />}
        </Field>
      )}
    </>
  );
  const check = (label: string, on: boolean, change: (v: boolean) => void) => (
    <label className="flex items-center gap-2 sm:col-span-2">
      <input type="checkbox" checked={on} onChange={(e) => change(e.target.checked)} />
      {label}
    </label>
  );
  const byPicker = (
    <div className="dash-seg" role="group" aria-label="How much">
      {([["amount", "Amount"], ["units", "Units"], ...(plan ? [] : [["all", "Everything"]])] as Array<[typeof f.by, string]>).map(([v, l]) => (
        <button key={v} type="button" aria-pressed={f.by === v} onClick={() => set({ by: v })}>
          {l}
        </button>
      ))}
    </div>
  );

  const fails = result?.fails ?? [];
  const unsure = !!result?.unsure;
  // Something reached NSE and something did not: say both, then let them go on.
  const partial = doneSoFar.length > 0;

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent
        className="max-w-2xl"
        onOpenAutoFocus={focusChosen}
        onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{step === "review" ? `Check the ${kind === "purchase" ? "order" : kind === "redemption" ? "redemption" : kind === "switch" ? "switch" : title}` : "New order on NSE"}</DialogTitle>
        </DialogHeader>

        {step === "form" && (
          <>
            <div className="nse-list mt-4">
              <div className="nse-quick" role="group" aria-label="Kind of order">
                {KINDS.map(([k, l]) => (
                  <button key={k} type="button" aria-pressed={kind === k} onClick={() => switchKind(k)}>
                    <KindIcon kind={k} />
                    {l}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4 space-y-4 text-sm">
              {(kind === "purchase" || kind === "xsip") && (
                <>
                  {cart.length > 0 && kind === "purchase" && (
                    <ul className="divide-y rounded-md bg-secondary/60 px-3">
                      {cart.map((l, i) => (
                        <li key={`${l.scheme.schemeCode}-${i}`} className="flex items-center justify-between gap-2 py-1.5">
                          <span className="min-w-0">
                            <span className="block truncate">
                              <SchemeName name={l.scheme.schemeName} />
                            </span>
                            <span className="text-xs text-muted-foreground">{l.folioNo ? `Folio ${l.folioNo}` : "New folio"}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1 tabular-nums">
                            {rupees(l.amount)}
                            <button type="button" className="btn-icon" aria-label={`Remove ${l.scheme.schemeName}`} onClick={() => setCart((c) => c.filter((_, j) => j !== i))}>
                              <Trash2 className="size-4" aria-hidden />
                            </button>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Field label={cart.length && kind === "purchase" ? "Another scheme" : "Scheme"} required={!cart.length}>
                    {() => <SchemePicker key={`${kind}-${cart.length}`} purpose={kind === "xsip" ? "sip" : "purchase"} value={scheme} held={holdings} onPick={pickScheme} />}
                  </Field>
                </>
              )}

              {scheme && kind === "purchase" && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {amountField("Amount", Number((inFolio ? scheme.additionalMinPurchase : scheme.minPurchase) ?? 0) > 0 ? `From ${rupees((inFolio ? scheme.additionalMinPurchase : scheme.minPurchase) ?? 0)}` : undefined)}
                  {folioField}
                  {f.folio === "typed" && typedFolioField(true)}
                  <div className="sm:col-span-2">
                    <Button size="sm" disabled={!!lineProblem} onClick={addLine} icon={<Plus className="size-4" aria-hidden />}>
                      Add another scheme
                    </Button>
                  </div>
                </div>
              )}

              {scheme && kind === "xsip" && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {amountField("Instalment", help.minAmount ? `From ${rupees(help.minAmount)}` : undefined)}
                  {mandates.length ? (
                    <Field label="Mandate" required hint={mandate && mandate.status !== "approved" ? "Still with the bank, so the SIP starts later" : undefined}>
                      {(id, d) => (
                        <select
                          id={id}
                          aria-describedby={d}
                          className="input-base w-full"
                          value={f.mandateId}
                          onChange={(e) => {
                            setStartTouched(false);
                            set({ mandateId: e.target.value });
                          }}
                        >
                          {mandates.map((m) => (
                            <option key={m.id} value={m.mandateId ?? ""}>
                              {mandateLabel(m)} · up to {rupees(m.amount)}
                              {m.status !== "approved" ? " · with the bank" : ""}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                  ) : (
                    <div className="rounded-md bg-warning/5 px-3 py-2">
                      <p>The client has no mandate yet.</p>
                      <Button size="sm" className="mt-1.5" onClick={onNeedMandate}>
                        Set up a mandate
                      </Button>
                    </div>
                  )}
                  {scheduleFields}
                  {folioField}
                  {f.folio === "typed" && typedFolioField(true)}
                  {check("Take the first instalment today", f.firstOrderToday, (v) => {
                    setStartTouched(false);
                    set({ firstOrderToday: v });
                  })}
                  {check("Step up the instalment", f.stepUp, (v) => set({ stepUp: v }))}
                  {f.stepUp && (
                    <>
                      <Field label="Increase by (₹)" required hint={`From ${formatDate(stepUpStart)}`}>
                        {(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" className="input-base w-full" value={f.stepUpAmount} onChange={(e) => set({ stepUpAmount: decimals(e.target.value) })} />}
                      </Field>
                      <Field label="Every">
                        {(id) => (
                          <select id={id} className="input-base w-full" value={f.stepUpFrequency} onChange={(e) => set({ stepUpFrequency: e.target.value as "annual" | "semi-annual" })}>
                            <option value="annual">Year</option>
                            <option value="semi-annual">Six months</option>
                          </select>
                        )}
                      </Field>
                    </>
                  )}
                </div>
              )}

              {outgoing && (
                <>
                  {holdings.length > 0 && (
                    <Field label={twoSchemes ? "Out of" : "Holding"} required>
                      {() => (
                        <HoldingPicker
                          holdings={holdings}
                          value={holdingKey}
                          onPick={(k) => {
                            setHoldingKey(k);
                            setToScheme(null);
                          }}
                        />
                      )}
                    </Field>
                  )}
                  {typed && (
                    <div className="space-y-3">
                      <Field label={twoSchemes ? "From scheme" : "Scheme"} required>
                        {() => <SchemePicker purpose="redemption" value={scheme} onPick={pickScheme} />}
                      </Field>
                      {typedFolioField(kind === "redemption")}
                    </div>
                  )}
                  {twoSchemes && fromCode && (
                    <Field label="Into" required hint={toScheme ? undefined : "The same fund house only"}>
                      {() => <SchemePicker purpose="purchase" amc={amc} value={toScheme} onPick={(s) => setToScheme(s)} />}
                    </Field>
                  )}
                  <div className="space-y-2">
                    {byPicker}
                    {f.by !== "all" && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {f.by === "amount" ? (
                          amountField(plan ? "Each time" : "Amount", holding?.value != null ? `Worth ${rupees(Math.round(holding.value))}` : undefined)
                        ) : (
                          <Field label="Units" required hint={holding?.units != null ? `Holds ${holding.units.toLocaleString("en-IN", { maximumFractionDigits: 3 })}` : undefined}>
                            {(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" className="input-base w-full tabular-nums" value={f.units} onChange={(e) => set({ units: decimals(e.target.value) })} />}
                          </Field>
                        )}
                        {plan && scheduleFields}
                        {plan && check("Do the first one today", f.firstOrderToday, (v) => {
                          setStartTouched(false);
                          set({ firstOrderToday: v });
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
            <DialogFooter className="sm:items-center">
              {problem && <span className="text-sm text-muted-foreground sm:mr-auto">{problem}</span>}
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={!!problem}
                onClick={() => {
                  setResult(null);
                  setStep("review");
                }}
              >
                Review
              </Button>
            </DialogFooter>
          </>
        )}

        {step === "review" && (
          <>
            <div className="mt-4 space-y-3 text-sm">
              {(kind !== "purchase" || lines.length > 0) && (
                <div className="nse-total">
                  <div className="flex items-center gap-3">
                    <KindIcon kind={kind} />
                    <div>
                      <div className="font-medium">{title}</div>
                      <div className="text-xs text-muted-foreground">{plan ? FREQ_LABEL[f.frequency] : lines.length > 1 && kind === "purchase" ? `${lines.length} schemes` : "One time"}</div>
                    </div>
                  </div>
                  <div className="nse-total-value">{kind === "purchase" ? rupees(total) : howText}</div>
                </div>
              )}
              {kind === "purchase" ? (
                lines.length > 0 && (
                  <ul className="divide-y rounded-md bg-secondary/60 px-3">
                    {lines.map((l, i) => (
                      <li key={`${l.scheme.schemeCode}-${i}`} className="flex justify-between gap-3 py-2">
                        <span>
                          <SchemeName name={l.scheme.schemeName} />
                          <span className="block text-xs text-muted-foreground">{l.folioNo ? `Folio ${l.folioNo}` : "New folio"}</span>
                        </span>
                        <span className="shrink-0 font-medium tabular-nums">{rupees(l.amount)}</span>
                      </li>
                    ))}
                  </ul>
                )
              ) : (
                <dl className="divide-y rounded-md bg-secondary/60 px-3">
                  {review.map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-4 py-2">
                      <dt className="shrink-0 text-muted-foreground">{k}</dt>
                      <dd className="text-right font-medium">{v}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {fails.map((x) => (
                <div key={`${x.what}-${x.why}`} className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2" role="alert">
                  <div className="font-medium">Not placed: {x.what}</div>
                  <div>{x.why}</div>
                </div>
              ))}
              {unsure && (
                <div className="rounded-md border border-warning/50 bg-warning/5 px-3 py-2" role="alert">
                  NSE&apos;s answer did not arrive for {partial || fails.length ? "one of these" : "this order"}. It may have gone through, so do not place it again. Use Check status in a few minutes.
                </div>
              )}
              {partial && <p>{doneSoFar.length === 1 ? "One order was" : `${doneSoFar.length} orders were`} placed on NSE.</p>}
              {!result && (
                <div className="space-y-2 pt-1 text-muted-foreground">
                  <div className="nse-list">
                    <JourneyBar steps={orderJourney({ kind, status: "submitting", exchangeRef: null }).steps} />
                  </div>
                  <p>{kind === "purchase" ? "Next, you choose how the client pays. They approve and pay on one NSE link." : "Next, the client approves it on NSE's link with a one-time password."}</p>
                  {cut && <p>{cut}</p>}
                </div>
              )}
            </div>
            <DialogFooter>
              {(!result || fails.length > 0) && (
                <Button variant="ghost" disabled={saving} className="sm:mr-auto" icon={<ArrowLeft className="size-4" aria-hidden />} onClick={() => setStep("form")}>
                  {fails.length ? "Correct it" : "Back"}
                </Button>
              )}
              {!result ? (
                <Button variant="primary" loading={saving} onClick={place}>
                  {lines.length > 1 && kind === "purchase" ? `Place ${lines.length} orders on NSE` : "Place on NSE"}
                </Button>
              ) : partial ? (
                <Button variant="primary" onClick={() => onPlaced(doneSoFar)}>
                  {kind === "purchase" ? "Set the payment" : "Continue"}
                </Button>
              ) : (
                <Button onClick={onClose}>Close</Button>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
