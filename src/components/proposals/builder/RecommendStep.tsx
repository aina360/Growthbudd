"use client";

/**
 * Step 2 — the one recommendation list.
 *
 * Mutual fund rows carry their own type — SIP, Lumpsum, SWP or STP — with the
 * fields that type needs. Those used to live on a separate "recommendation
 * worksheet" page whose rows the client never saw; now what the RM plans here
 * is exactly what the PDF and the client's approval page show.
 *
 * Every MF row is checked against the client's risk profile as it is added
 * (lib/proposals/fit.ts), and the footer shows the equity share once this
 * money goes in against the profile's ceiling. A row kept above the band asks
 * for a reason, which goes into the suitability record.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Layers, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { SchemeAutocomplete } from "@/components/mf/SchemeAutocomplete";
import { AmcSelect } from "@/components/mf/AmcSelect";
import { SelectField } from "@/components/ui/SelectField";
import type { ProposalLineItem, RecommendationType } from "@/db/schema/proposals";
import type { HeldScheme, HeldSip, ProposalSnapshot, SnapshotGoal } from "@/lib/proposals/snapshot";
import { DEFAULT_PROPOSAL_SETTINGS, returnCapFor, CAP_LABELS, type ProposalSettings } from "@/lib/proposals/settings-core";
import { differentAmc, lineHoldingNotes } from "@/lib/proposals/holdings-check";
import { memberIdOf, namesMembers, peopleOnLines, riskRuleFor, snapshotFor, type ProposalPeople } from "@/lib/proposals/members-core";
import { proposalAllocation } from "@/lib/proposals/allocation";
import { goalEffect } from "@/lib/proposals/goal-effect";
import { AllocationBars } from "@/components/proposals/AllocationBars";
import { ModelPortfolioPicker } from "./ModelPortfolioPicker";
import type { FirmVerdict, SchemeFacts, TaxEstimate } from "@/db/schema/proposals";
import { equityAfter, lineFit } from "@/lib/proposals/fit";
import { aboutSip, buysNothing, goesInto, isLeaving, isPortfolioChange, isUnnamed, itemKindLabel, itemSipRaised, itemSipReduced, recommendationType, RT_LABEL, totals } from "@/lib/proposals/items";
import { riskometerLevel } from "@/lib/mf/scheme-risk";
import { performanceText, reName, sipText } from "@/lib/mf/scheme-performance-core";
import { formatDate } from "@/lib/format";
import { INSURERS } from "@/lib/insurance/insurers";
import { nfoClosed, nfoText } from "@/lib/mf/nfo-core";
import { PortfolioPanel, sipFrequencyText, type FamilyMember } from "./PortfolioPanel";

export type Item = ProposalLineItem;
type MF = Extract<Item, { kind: "mf" }>;
type Ins = Extract<Item, { kind: "insurance" }>;
type PMS = Extract<Item, { kind: "pms" }>;
type AIF = Extract<Item, { kind: "aif" }>;
type Other = Extract<Item, { kind: "other" }>;

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

const ADD: Array<{ label: string; make: () => Item; needs?: "holdings" | "sips"; portfolio?: boolean }> = [
  // The firm distributes Regular plans only (2026-10-07), so every MF line starts Regular.
  { label: "SIP", make: () => ({ kind: "mf", schemeName: "", recommendationType: "sip", planType: "regular" }) },
  { label: "Lumpsum", make: () => ({ kind: "mf", schemeName: "", recommendationType: "lumpsum", planType: "regular" }) },
  { label: "SWP", make: () => ({ kind: "mf", schemeName: "", recommendationType: "swp", planType: "regular" }) },
  { label: "STP", make: () => ({ kind: "mf", schemeName: "", recommendationType: "stp", planType: "regular" }) },
  { label: "Switch", make: () => ({ kind: "mf", schemeName: "", recommendationType: "switch", planType: "regular" }), needs: "holdings" },
  { label: "Redeem & repurchase", make: () => ({ kind: "mf", schemeName: "", recommendationType: "redeem_repurchase", planType: "regular" }), needs: "holdings", portfolio: true },
  { label: "Redeem", make: () => ({ kind: "mf", schemeName: "", recommendationType: "redeem", planType: "regular" }), needs: "holdings" },
  { label: "Change SIP", make: () => ({ kind: "mf", schemeName: "", recommendationType: "sip_change", planType: "regular" }), needs: "sips", portfolio: true },
  { label: "Stop SIP", make: () => ({ kind: "mf", schemeName: "", recommendationType: "sip_stop", planType: "regular" }), needs: "sips", portfolio: true },
  { label: "Insurance", make: () => ({ kind: "insurance", policyName: "" }) },
  { label: "PMS", make: () => ({ kind: "pms", strategyName: "" }) },
  { label: "AIF", make: () => ({ kind: "aif", fundName: "" }) },
  { label: "Other (FD / bonds)", make: () => ({ kind: "other", productName: "" }) },
];

export function RecommendStep({
  items,
  setItems,
  people,
  portfolio,
  members = [],
  familyId = null,
  activeMember = null,
  onActiveMember,
  memberLoading,
  locked,
  flagUnnamed,
}: {
  items: Item[];
  setItems: (next: Item[]) => void;
  people: ProposalPeople;
  /** The firm changes existing investments in a proposal (portfolio-flag.ts). */
  portfolio?: boolean;
  /** A family proposal's members — every line says whose it is. */
  members?: FamilyMember[];
  familyId?: string | null;
  /** The member the portfolio shows and new lines are for. */
  activeMember?: string | null;
  onActiveMember?: (id: string) => void;
  memberLoading?: boolean;
  locked?: boolean;
  /** Mark the lines that have no scheme or name. */
  flagUnnamed?: boolean;
}) {
  const main = people.main;
  const family = members.length > 0;
  // Whose holdings the portfolio shows, and who a new line is for.
  const active = activeMember ? snapshotFor({ memberId: activeMember }, people) : main;
  const t = useMemo(() => totals(items), [items]);
  const netSip = t.monthly + t.sipRaised - t.sipReduced - t.sipStopped;
  // Each person's own book against their own band.
  const equity = useMemo(
    () => peopleOnLines(items, people).map((s) => ({ s, eq: equityAfter(items.filter((it) => snapshotFor(it, people) === s), s) })),
    [items, people],
  );
  const eq = equity.length === 1 ? equity[0].eq : !equity.length ? equityAfter(items, main) : null;
  const investorId = main?.kind === "investor" ? main.subjectId : null;
  const settings = useProposalSettings();
  const check = useServerCheck(items, investorId, familyId, !!locked);
  const alloc = useMemo(() => proposalAllocation(people, items), [people, items]);
  const goalRows = peopleOnLines(items, people)
    .flatMap((s) => s.goals)
    .map((g) => ({ g, e: goalEffect(g, items) }))
    .filter((x): x is { g: SnapshotGoal; e: NonNullable<ReturnType<typeof goalEffect>> } => !!x.e);
  const [modelOpen, setModelOpen] = useState(false);

  const patch = (i: number, p: Partial<Item>) => setItems(items.map((it, j) => (j === i ? ({ ...it, ...p } as Item) : it)));
  const remove = (i: number) => setItems(items.filter((_, j) => j !== i));
  const nameOf = (id: string | null) => members.find((m) => m.id === id)?.name;
  // Newest at the top, as the old form did — for the member on show, in a family.
  const add = (lines: Item[]) =>
    setItems([...(family && activeMember ? lines.map((l) => ({ ...l, memberId: activeMember, memberName: nameOf(activeMember) }) as Item) : lines), ...items]);
  const setMember = (i: number, id: string) => {
    const it = items[i];
    // Another person's holding, SIP, folio or goal cannot follow the line.
    const held = it.kind === "mf" && (isPortfolioChange(it.recommendationType) || !!it.folioNumber);
    patch(i, {
      memberId: id,
      memberName: nameOf(id),
      ...(it.kind === "mf" ? { goalId: undefined, goal: undefined } : {}),
      ...(held ? { schemeName: "", schemeCode: undefined, folioNumber: undefined, amcName: undefined, category: undefined, sipId: undefined, sipAmount: undefined, sipFrequency: undefined, sipDayNow: undefined, newSipAmount: undefined, amount: undefined, allUnits: undefined } : {}),
    } as Partial<Item>);
  };

  return (
    <div className="space-y-3">
      {portfolio && !locked && (
        <PortfolioPanel
          members={members}
          activeId={activeMember}
          onActive={(id) => onActiveMember?.(id)}
          snapshot={active}
          loading={!!memberLoading}
          items={items}
          mapCategory={mapSchemeCategory}
          onAdd={(line) => add([line])}
        />
      )}
      {!locked && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Add a recommendation">
          {ADD.filter((a) => (portfolio || !a.portfolio) && (!a.needs || (a.needs === "sips" ? active?.holdings?.sips.length : active?.holdings?.schemes.length))).map((a) => (
            <button key={a.label} type="button" onClick={() => add([a.make()])} className="btn-secondary text-xs">
              <Plus className="size-3.5" /> {a.label}
            </button>
          ))}
          {settings.modelPortfolios.length > 0 && (
            <button type="button" onClick={() => setModelOpen((o) => !o)} className="btn-secondary text-xs" aria-expanded={modelOpen}>
              <Layers className="size-3.5" /> Model portfolio
            </button>
          )}
        </div>
      )}
      {modelOpen && !locked && (
        <ModelPortfolioPicker
          portfolios={settings.modelPortfolios}
          profile={active?.risk.category ?? null}
          onCancel={() => setModelOpen(false)}
          onAdd={(lines) => { add(lines); setModelOpen(false); }}
        />
      )}

      {items.length === 0 ? (
        <div className="text-sm text-muted-foreground text-center py-8 rounded-lg bg-secondary/50">
          No recommendations yet. Add a SIP, Lumpsum, SWP or STP — or insurance, PMS, AIF or other products.
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map((it, i) => {
            const fit = lineFit(it, riskRuleFor(it, people));
            const who = snapshotFor(it, people);
            const held = who?.holdings?.schemes ?? [];
            const unnamed = flagUnnamed && isUnnamed(it);
            return (
              <li key={i} className={`rounded-xl border p-4 ${unnamed ? "border-destructive bg-destructive/5" : "border-border/70 bg-background"}`}>
                <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="text-2xs font-medium text-muted-foreground tabular-nums">Line {i + 1}</span>
                    <Badge tone="accent" raw>{itemKindLabel(it)}</Badge>
                    {it.kind === "mf" &&
                      (fit.status === "fits" ? (
                        <Badge tone="success" raw dot>Fits the profile</Badge>
                      ) : fit.status === "above" ? (
                        <Badge tone="warning" raw dot>Above the risk band</Badge>
                      ) : null)}
                  </div>
                  {family && !locked && (
                    <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
                      For
                      <SelectField
                        value={memberIdOf(it) ?? main?.subjectId ?? ""}
                        onChange={(e) => setMember(i, e.target.value)}
                        className="input-base w-48 text-sm"
                      >
                        {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                      </SelectField>
                    </label>
                  )}
                  {!locked && (
                    <button type="button" onClick={() => remove(i)} className="btn-icon hover:text-rose-600" aria-label="Remove this recommendation">
                      <Trash2 className="size-3.5" />
                    </button>
                  )}
                </div>
                {unnamed && (
                  <p className="text-xs font-medium text-destructive mb-2">
                    {it.kind === "mf" ? "No scheme selected. Pick one from the list, or remove this line." : "This line has no name. Type one, or remove this line."}
                  </p>
                )}
                <fieldset disabled={locked} className="contents">
                  {it.kind === "mf" && (
                    <MFRow
                      item={it}
                      onPatch={(p) => patch(i, p)}
                      goals={who?.goals.map((g) => g.name) ?? []}
                      goalList={who?.goals ?? []}
                      held={held}
                      sips={who?.holdings?.sips ?? []}
                      portfolio={!!portfolio}
                      settings={settings}
                    />
                  )}
                  {it.kind === "insurance" && <InsRow item={it} onPatch={(p) => patch(i, p)} />}
                  {it.kind === "pms" && <PMSRow item={it} onPatch={(p) => patch(i, p)} />}
                  {it.kind === "aif" && <AIFRow item={it} onPatch={(p) => patch(i, p)} />}
                  {it.kind === "other" && <OtherRow item={it} onPatch={(p) => patch(i, p)} />}
                </fieldset>
                {it.kind === "mf" && (
                  <LineChecks
                    item={it as MF}
                    notes={lineHoldingNotes(i, items, held)}
                    server={check.lines[i]}
                    settings={settings}
                    locked={locked}
                    onPatch={(p) => patch(i, p)}
                  />
                )}
                {it.kind === "mf" && fit.status !== "fits" && fit.message && (
                  <p className={`text-2xs mt-2 ${fit.status === "above" ? "text-warning" : "text-muted-foreground"}`}>{fit.message}</p>
                )}
                {it.kind === "mf" && fit.status === "above" && (
                  <label className="block mt-2">
                    <span className="text-2xs font-medium text-muted-foreground">
                      Reason to keep it — saved to the client's suitability record
                    </span>
                    <input
                      value={(it as MF).suitabilityReason ?? ""}
                      onChange={(e) => patch(i, { suitabilityReason: e.target.value } as Partial<MF>)}
                      placeholder="e.g. Client asked for small-cap exposure for a 15-year goal; discussed the risk."
                      className="input-base text-sm mt-1"
                      disabled={locked}
                    />
                  </label>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {items.length > 0 && (
        <div className="rounded-lg bg-secondary/60 p-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <span className="text-muted-foreground">Monthly SIP <b className="text-foreground tabular-nums">{t.monthly ? inr(t.monthly) : "—"}</b></span>
          <span className="text-muted-foreground">One-time <b className="text-foreground tabular-nums">{t.oneTime ? inr(t.oneTime) : "—"}</b></span>
          {t.transfers > 0 && (
            <span className="text-muted-foreground">Transfers <b className="text-foreground tabular-nums">{inr(t.transfers)}</b></span>
          )}
          {t.redemptions > 0 && (
            <span className="text-muted-foreground">Redeemed <b className="text-foreground tabular-nums">{inr(t.redemptions)}</b></span>
          )}
          {([["SIP raised by", t.sipRaised], ["SIP reduced by", t.sipReduced], ["SIP stopped", t.sipStopped]] as const).map(([label, v]) => v > 0 && (
            <span key={label} className="text-muted-foreground">{label} <b className="text-foreground tabular-nums">{inr(v)}/month</b></span>
          ))}
          {t.sipRaised + t.sipReduced + t.sipStopped > 0 && (
            <span className="text-muted-foreground">Net SIP <b className="text-foreground tabular-nums">{netSip >= 0 ? "+" : "−"}{inr(Math.abs(netSip))}/month</b></span>
          )}
          {eq && <span className="text-muted-foreground">
            Equity after{" "}
            <b className={`tabular-nums ${eq.aboveBand ? "text-warning" : "text-foreground"}`}>{eq.pct != null ? `${Math.round(eq.pct)}%` : "—"}</b>
            {eq.ceiling != null && <span className="text-2xs"> (band up to {eq.ceiling}%)</span>}
          </span>}
        </div>
      )}
      {equity.map(({ s, eq }) => eq.aboveBand && (
        <div key={s.subjectId} className="rounded-lg border border-warning/50 bg-warning/5 text-sm p-3">
          {eq.before != null && eq.before > (eq.ceiling ?? 100) ? (
            <>
              {equity.length > 1 ? `${s.name}'s` : "The client's"} equity share is already {Math.round(eq.before)}%, above the {eq.ceiling}% a {ruleName(s)} profile
              allows, and this proposal {eq.pct! > eq.before ? `takes it to about ${Math.round(eq.pct!)}%` : `brings it to about ${Math.round(eq.pct!)}%`}.
              Consider adding debt or hybrid lines to bring it back towards the band.
            </>
          ) : (
            <>
              This proposal takes {equity.length > 1 ? `${s.name}'s` : "the client's"} equity share to about {Math.round(eq.pct!)}%, above the {eq.ceiling}% a{" "}
              {ruleName(s)} profile allows. Keep a reason on the rows driving it, or rebalance.
            </>
          )}
        </div>
      ))}
      {alloc && alloc.beforeTotal > 0 && (
        <div className="rounded-lg border border-border/70 p-3">
          <p className="text-xs font-medium mb-2">Asset mix — today and after this proposal</p>
          <AllocationBars view={alloc} />
        </div>
      )}
      {goalRows.length > 0 && (
        <div className="rounded-lg border border-border/70 p-3 space-y-1 text-sm">
          {goalRows.map(({ g, e }) => (
            <p key={g.id}>
              <span className="font-medium">{g.name}</span>
              <span className="text-muted-foreground"> — on track for </span>
              <span className="tabular-nums">{e.beforePct}%</span>
              <span className="text-muted-foreground"> of the target today, </span>
              <span className={`tabular-nums font-semibold ${e.afterPct >= 100 ? "text-success" : ""}`}>{e.afterPct}%</span>
              <span className="text-muted-foreground"> with this proposal</span>
            </p>
          ))}
        </div>
      )}
      {check.errors.length > 0 && !locked && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm space-y-1" role="alert">
          <p className="font-medium text-destructive">Fix before saving</p>
          {check.errors.map((e) => <p key={e}>{e}</p>)}
        </div>
      )}
    </div>
  );
}

const ruleName = (s: ProposalSnapshot) => String(s.risk.ruleProfile ?? s.risk.category ?? "").replace(/_/g, " ");

/** The firm's proposal rules (Settings → Proposals), read once. */
function useProposalSettings(): ProposalSettings {
  const [s, setS] = useState<ProposalSettings>(DEFAULT_PROPOSAL_SETTINGS);
  useEffect(() => {
    let live = true;
    fetch("/api/settings/proposals")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (live && j?.settings) setS(j.settings); })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  return s;
}

type ServerLine = { firmVerdict: FirmVerdict | null; toFirmVerdict: FirmVerdict | null; schemeFacts: SchemeFacts | null; taxEstimate: TaxEstimate | null };

/** What the save would stamp and refuse (POST /api/proposals/check), a
 *  moment after the RM stops typing. */
function useServerCheck(items: Item[], investorId: string | null, familyId: string | null, locked: boolean) {
  const [state, setState] = useState<{ lines: ServerLine[]; errors: string[] }>({ lines: [], errors: [] });
  const key = JSON.stringify(items);
  const seq = useRef(0);
  useEffect(() => {
    if (locked || !items.some((it) => it.kind === "mf")) { setState({ lines: [], errors: [] }); return; }
    const n = ++seq.current;
    const timer = setTimeout(() => {
      fetch("/api/proposals/check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ investorId, familyId, products: items }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => { if (j && n === seq.current) setState({ lines: j.lines ?? [], errors: j.errors ?? [] }); })
        .catch(() => {});
    }, 700);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, investorId, familyId, locked]);
  return state;
}

const VERDICT_TEXT: Record<FirmVerdict, string> = { pass: "Firm review: Pass", watch: "Firm review: Watch", reject: "Firm review: Reject" };
const lakh = (n: number) =>
  n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(2)} L` : `₹${Math.round(n).toLocaleString("en-IN")}`;

/** Under an MF line: what the client already holds, the firm's verdict (and a
 *  reason for a Reject), the scheme's facts and a switch / redemption's tax. */
function LineChecks({
  item, notes, server, settings, locked, onPatch,
}: {
  item: MF;
  notes: Array<{ tone: "info" | "warning"; text: string }>;
  server?: ServerLine;
  settings: ProposalSettings;
  locked?: boolean;
  onPatch: (p: Partial<MF>) => void;
}) {
  const rt = recommendationType(item);
  // A SIP that goes up puts more into its scheme, so the firm's review of it counts.
  const leaving = isPortfolioChange(rt) && !itemSipRaised(item);
  const verdict = leaving ? null : server?.firmVerdict ?? null;
  const toVerdict = goesInto(rt) ? server?.toFirmVerdict ?? null : null;
  const reject = verdict === "reject" || toVerdict === "reject";
  const facts = leaving ? null : server?.schemeFacts;
  const tax = leaving ? server?.taxEstimate : null;
  const nfo = !leaving ? nfoText(item.nfo) : null;
  if (!notes.length && !verdict && !toVerdict && !facts && !tax && !nfo) return null;
  return (
    <div className="mt-2 space-y-1 text-2xs">
      {nfo && <p className={nfoClosed(item.nfo) ? "text-destructive" : "text-muted-foreground"}>{nfo}</p>}
      {(verdict || toVerdict) && (
        <div className="flex flex-wrap gap-1.5">
          {verdict && <Badge tone={verdict === "reject" ? "danger" : verdict === "watch" ? "warning" : "success"} raw>{VERDICT_TEXT[verdict]}</Badge>}
          {toVerdict && (
            <Badge tone={toVerdict === "reject" ? "danger" : toVerdict === "watch" ? "warning" : "success"} raw>
              {rt === "switch" || rt === "redeem_repurchase" ? "New scheme — " : "Target — "}{VERDICT_TEXT[toVerdict]}
            </Badge>
          )}
        </div>
      )}
      {facts && (facts.expenseRatioPct != null || facts.benchmark) && (
        <p className="text-muted-foreground">
          {facts.expenseRatioPct != null && <>Expense ratio {facts.expenseRatioPct}%</>}
          {facts.expenseRatioPct != null && facts.benchmark && " · "}
          {facts.benchmark && <>Benchmark {facts.benchmark}</>}
          {facts.asOf && <> · from the firm&apos;s review of {formatDate(facts.asOf)}</>}
        </p>
      )}
      {notes.map((n) => (
        <p key={n.text} className={n.tone === "warning" ? "text-warning" : "text-muted-foreground"}>{n.text}</p>
      ))}
      {tax && (
        <p className="text-muted-foreground tabular-nums">
          Tax estimate on {lakh(tax.amount)}: gain {lakh(tax.gain)}
          {tax.gain > 0 && <> ({lakh(tax.ltGain)} long-term, {lakh(tax.stGain)} short-term{tax.equity ? ", equity rates" : ", at slab rate"})</>}
          {tax.shortTermPct > 0 && <> · {tax.shortTermPct}% of it bought in the last year</>}
          {tax.incomplete && <> · purchase history incomplete, so this may be low</>}
          . Check the exit load before acting.
        </p>
      )}
      {reject && settings.rejectNeedsReason && (
        <label className="block">
          <span className="font-medium text-muted-foreground">Reason to recommend a scheme the firm rated Reject</span>
          <input
            value={item.verdictReason ?? ""}
            onChange={(e) => onPatch({ verdictReason: e.target.value })}
            placeholder="e.g. Client already holds it and asked to continue; discussed the review."
            className="input-base text-sm mt-1"
            disabled={locked}
          />
        </label>
      )}
    </div>
  );
}

// ─── Row editors ───────────────────────────────────────────────────────────

function Num({ label, unit, value, onChange, step = "1", hint, invalid, max }: { label: string; unit?: string; value?: number; onChange: (n: number | undefined) => void; step?: string; hint?: string; invalid?: boolean; max?: number }) {
  return (
    <label className="block">
      <span className="text-2xs font-medium text-muted-foreground">
        {label}
        {unit && <span className="opacity-70 ml-1">({unit})</span>}
      </span>
      <input
        type="number"
        min={0}
        step={step}
        value={value ?? ""}
        max={max}
        onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
        className={`input-base text-sm mt-1 ${invalid ? "border-destructive" : ""}`}
        aria-invalid={invalid || undefined}
      />
      {hint && <span className={`block text-2xs mt-0.5 ${invalid ? "text-destructive" : "text-muted-foreground"}`}>{hint}</span>}
    </label>
  );
}

function Text({ label, value, onChange, placeholder, required }: { label: string; value: string; onChange: (s: string) => void; placeholder?: string; required?: boolean }) {
  return (
    <label className="block">
      <span className="text-2xs font-medium text-muted-foreground">
        {label}
        {required && <span className="text-rose-600 ml-0.5">*</span>}
      </span>
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="input-base text-sm mt-1" />
    </label>
  );
}

const MF_CATEGORIES = [
  "Large Cap", "Large & Mid Cap", "Mid Cap", "Small Cap", "Flexi Cap", "Multi Cap",
  "ELSS", "Index", "Hybrid", "Balanced Advantage", "Debt", "Liquid", "Gold", "Other",
];

/** Map a raw catalog category onto a clean bucket; most specific first. */
function mapSchemeCategory(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const rules: Array<[RegExp, string]> = [
    [/large\s*&\s*mid|large\s*and\s*mid/i, "Large & Mid Cap"],
    [/flexi\s*cap/i, "Flexi Cap"],
    [/multi\s*cap/i, "Multi Cap"],
    [/large\s*cap/i, "Large Cap"],
    [/mid\s*cap/i, "Mid Cap"],
    [/small\s*cap/i, "Small Cap"],
    [/elss|tax\s*saver/i, "ELSS"],
    [/index|nifty|sensex|etf/i, "Index"],
    [/balanced\s*advantage|dynamic\s*asset/i, "Balanced Advantage"],
    [/hybrid|balanced|arbitrage/i, "Hybrid"],
    [/liquid|overnight|money\s*market/i, "Liquid"],
    [/debt|bond|gilt|duration|credit/i, "Debt"],
    [/gold|silver|commodit/i, "Gold"],
  ];
  for (const [re, cat] of rules) if (re.test(raw)) return cat;
  return undefined;
}

/** Fields that belong to each MF type. Switching type clears the rest, so a
 *  SIP's monthly amount can't linger on a Lumpsum line and inflate totals. */
const TYPE_FIELDS: Record<RecommendationType, Array<keyof MF>> = {
  sip: ["sipDay", "monthlyAmount", "stepUpPct", "lumpsum", "sipTermYears", "expectedReturn", "projectedCorpus"],
  lumpsum: ["lumpsum", "sipTermYears", "expectedReturn", "projectedCorpus", "folioNumber"],
  swp: ["corpusRequired", "monthlyWithdrawal", "swpPeriodMonths", "sipDay", "folioNumber"],
  stp: ["toSchemeName", "toSchemeCode", "toCategory", "toAmcName", "monthlyTransfer", "numInstallments", "sipDay", "folioNumber"],
  switch: ["toSchemeName", "toSchemeCode", "toCategory", "toAmcName", "amount", "allUnits", "folioNumber"],
  redeem: ["amount", "allUnits", "folioNumber"],
  redeem_repurchase: ["toSchemeName", "toSchemeCode", "toCategory", "toAmcName", "amount", "allUnits", "folioNumber"],
  sip_stop: ["sipId", "sipAmount", "sipFrequency", "sipDayNow", "folioNumber"],
  sip_change: ["sipId", "sipAmount", "sipFrequency", "sipDayNow", "newSipAmount", "sipDay", "folioNumber"],
};
/** Where a line's scheme comes from: the scheme master, a holding, or a running SIP. */
const sourceOf = (rt: RecommendationType) => (aboutSip(rt) ? "sip" : isLeaving(rt) ? "held" : "master");
const ALL_TYPE_FIELDS = [...new Set(Object.values(TYPE_FIELDS).flat())];

/** Future value: lumpsum compounded annually (as before) + a monthly SIP
 *  that steps up once a year, paid at the start of each month. */
function projectSip(sip: number, lumpsum: number, years: number, ratePct: number, stepUpPct: number): number {
  const fvLump = lumpsum * Math.pow(1 + ratePct / 100, years);
  const m = ratePct / 100 / 12;
  let corpus = 0;
  let monthly = sip;
  for (let k = 0; k < Math.round(years * 12); k++) {
    if (k > 0 && k % 12 === 0) monthly *= 1 + stepUpPct / 100;
    corpus = (corpus + monthly) * (1 + m);
  }
  return Math.round(fvLump + corpus);
}

function MFRow({
  item, onPatch, goals, goalList, held, sips, portfolio, settings,
}: {
  item: MF;
  onPatch: (p: Partial<MF>) => void;
  goals: string[];
  goalList: SnapshotGoal[];
  held: HeldScheme[];
  sips: HeldSip[];
  portfolio: boolean;
  settings: ProposalSettings;
}) {
  const rt = recommendationType(item) ?? "sip";
  const [customCat, setCustomCat] = useState(false);
  const leaving = isLeaving(rt);
  // About something they already have: its scheme, folio and category are on record.
  const existing = isPortfolioChange(rt);
  const types: RecommendationType[] = [
    "sip", "lumpsum", "swp", "stp",
    ...(held.length || leaving ? (["switch", "redeem"] as const) : []),
    ...((portfolio && held.length) || rt === "redeem_repurchase" ? (["redeem_repurchase"] as const) : []),
    ...((portfolio && sips.length) || aboutSip(rt) ? (["sip_change", "sip_stop"] as const) : []),
  ];
  const cap = returnCapFor(settings, item);
  const overCap = !!cap && item.expectedReturn != null && item.expectedReturn > cap.cap;
  const capHint = cap ? `Firm cap ${cap.cap}% for ${CAP_LABELS[cap.cls].toLowerCase()}` : undefined;

  const day = portfolio || item.sipDay ? (
    <DayField
      label={rt === "swp" ? "SWP day" : rt === "stp" ? "STP day" : rt === "sip_change" ? "New SIP day" : "SIP day"}
      value={item.sipDay}
      empty={rt === "sip_change" ? (item.sipDayNow ? `Same day (${item.sipDayNow})` : "Same day") : "Not decided"}
      onChange={(d) => onPatch({ sipDay: d })}
    />
  ) : null;

  // Keep the projection current for SIP and Lumpsum lines.
  useEffect(() => {
    const years = Number(item.sipTermYears ?? 0);
    const rate = Number(item.expectedReturn ?? 0);
    if (years <= 0 || rate <= 0) return;
    let next: number | null = null;
    if (rt === "sip") {
      const sip = Number(item.monthlyAmount ?? 0), lump = Number(item.lumpsum ?? 0);
      if (sip > 0 || lump > 0) next = projectSip(sip, lump, years, rate, Number(item.stepUpPct ?? 0));
    } else if (rt === "lumpsum") {
      const lump = Number(item.lumpsum ?? 0);
      if (lump > 0) next = Math.round(lump * Math.pow(1 + rate / 100, years));
    }
    if (next != null && next !== item.projectedCorpus) onPatch({ projectedCorpus: next });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rt, item.lumpsum, item.monthlyAmount, item.sipTermYears, item.expectedReturn, item.stepUpPct]);

  function setType(next: RecommendationType) {
    if (next === rt) return;
    const keep = new Set(TYPE_FIELDS[next]);
    const cleared: Partial<MF> = { recommendationType: next };
    for (const f of ALL_TYPE_FIELDS) if (!keep.has(f)) (cleared as Record<string, unknown>)[f] = undefined;
    // Into / out of a holding is a different scheme from a new purchase.
    if (sourceOf(next) !== sourceOf(rt)) Object.assign(cleared, { schemeName: "", schemeCode: undefined, folioNumber: undefined, amcName: undefined, category: undefined, riskRating: undefined, nfo: null });
    // A new fund offer takes a SIP or a lumpsum only.
    else if (item.nfo && next !== "sip" && next !== "lumpsum") Object.assign(cleared, { schemeName: "", schemeCode: undefined, nfo: null });
    onPatch(cleared);
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div className="sm:col-span-3">
        <span className="text-2xs font-medium text-muted-foreground">{portfolio ? "What to do" : "How the money goes in"}</span>
        <div className="mt-1 flex w-fit flex-wrap rounded-lg bg-secondary p-0.5 gap-0.5" role="group" aria-label="Recommendation type">
          {types.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={rt === k}
              onClick={() => setType(k)}
              className={`px-3 py-1 text-xs rounded-md ${rt === k ? "bg-background shadow-sm font-semibold" : "text-muted-foreground"}`}
            >
              {RT_LABEL[k]}
            </button>
          ))}
        </div>
      </div>

      {aboutSip(rt) ? (
        <SipPicker item={item} sips={sips} onPatch={onPatch} label={rt === "sip_stop" ? "SIP to stop" : "SIP to change"} />
      ) : leaving ? (
        <HoldingPicker item={item} held={held} onPatch={onPatch} label={rt === "switch" ? "Switch out of" : "Redeem from"} />
      ) : (
      <div className="sm:col-span-2">
        <span className="text-2xs font-medium text-muted-foreground">
          {rt === "stp" ? "From scheme" : "Scheme"} <span className="text-rose-500">*</span>
        </span>
        <div className="mt-1">
          {/* Picked from the firm's Scheme Master only (narrowed to the AMC when one is chosen). */}
          {/* Regular plans only: a distributor's proposal recommends the plan it services. */}
          <SchemeAutocomplete
            defaultValue={item.schemeName}
            amc={item.amcName || null}
            plan="regular"
            nfo={rt === "sip" || rt === "lumpsum"}
            onClear={() => onPatch({ schemeName: "", schemeCode: undefined, nfo: null })}
            onSelect={(s) =>
              onPatch({
                schemeName: s.schemeName,
                // A new fund offer has no scheme code yet: it carries its AMFI NFO id.
                schemeCode: s.nfo ? undefined : s.schemeCode ?? item.schemeCode,
                nfo: s.nfo ?? null,
                amcName: s.amc ?? item.amcName,
                // The folio was the old scheme's.
                folioNumber: undefined,
                category: mapSchemeCategory(s.category) ?? item.category,
                // The scheme decides these two, so a new pick replaces the old
                // scheme's values (or clears them when it is not known).
                riskRating: riskometerLevel(s.risk?.band),
                // The search lists Regular plans only (plan="regular"), and the
                // firm sells nothing else.
                planType: "regular",
              })
            }
            placeholder="Search your Scheme Master…"
          />
        </div>
        <SchemeReturns code={item.schemeCode} name={item.schemeName} sipMonthly={rt === "sip" ? item.monthlyAmount ?? null : undefined} />
      </div>
      )}
      {!existing && (
      <label className="block">
        <span className="text-2xs font-medium text-muted-foreground">AMC</span>
        <div className="mt-1">
          <AmcSelect
            value={item.amcName}
            aria-label="AMC"
            // A scheme belongs to one AMC: changing the AMC drops a scheme from another one.
            onChange={(v) => onPatch(v !== (item.amcName ?? "") && item.schemeName
              ? { amcName: v, schemeName: "", schemeCode: undefined }
              : { amcName: v })}
          />
        </div>
      </label>
      )}

      {!existing && (
      <label className="block">
        <span className="text-2xs font-medium text-muted-foreground">Category</span>
        {customCat || (item.category && !MF_CATEGORIES.includes(item.category)) ? (
          <div className="flex items-center gap-1 mt-1">
            <input value={item.category ?? ""} onChange={(e) => onPatch({ category: e.target.value })} placeholder="Type a category" className="input-base text-sm w-full" />
            <button type="button" onClick={() => { setCustomCat(false); onPatch({ category: "" }); }} className="btn-ghost text-xs px-2 shrink-0" aria-label="Back to the list">↩</button>
          </div>
        ) : (
          <select
            value={item.category ?? ""}
            onChange={(e) => (e.target.value === "__custom__" ? (setCustomCat(true), onPatch({ category: "" })) : onPatch({ category: e.target.value }))}
            className="input-base text-sm w-full mt-1"
          >
            <option value="">— Select —</option>
            {MF_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            <option value="__custom__">+ Other…</option>
          </select>
        )}
      </label>
      )}

      {!buysNothing(item) && (
      <label className="block">
        <span className="text-2xs font-medium text-muted-foreground">{leaving ? "Riskometer (new scheme)" : "Riskometer"}</span>
        <SelectField value={item.riskRating ?? ""} onChange={(e) => onPatch({ riskRating: (e.target.value || undefined) as any })} className="input-base text-sm mt-1">
          <option value="">Select…</option>
          <option value="low">Low</option>
          <option value="low_to_moderate">Low to moderate</option>
          <option value="moderate">Moderate</option>
          <option value="moderately_high">Moderately high</option>
          <option value="high">High</option>
          <option value="very_high">Very high</option>
        </SelectField>
      </label>
      )}

      {!aboutSip(rt) && (
      <label className="block">
        <span className="text-2xs font-medium text-muted-foreground">Plan</span>
        <SelectField value={item.planType === "direct" ? "direct" : "regular"} onChange={(e) => onPatch({ planType: e.target.value as any })} className="input-base text-sm mt-1">
          <option value="regular">Regular</option>
          {/* Regular only (the firm's rule, 2026-10-07). A line saved as Direct
              before that still says so until it is changed. */}
          {item.planType === "direct" && <option value="direct">Direct</option>}
        </SelectField>
      </label>
      )}

      {rt === "sip" && (
        <>
          <Num label="Monthly SIP" unit="₹/mo" value={item.monthlyAmount} onChange={(n) => onPatch({ monthlyAmount: n })} />
          <Num label="Annual step-up" unit="%" value={item.stepUpPct} onChange={(n) => onPatch({ stepUpPct: n })} step="0.5" />
          <Num label="Starting lumpsum" unit="₹, optional" value={item.lumpsum} onChange={(n) => onPatch({ lumpsum: n })} />
          <Num label="Term" unit="yrs" value={item.sipTermYears} onChange={(n) => onPatch({ sipTermYears: n })} />
          <Num label="Expected return" unit="% p.a." value={item.expectedReturn} onChange={(n) => onPatch({ expectedReturn: n })} step="0.1" hint={capHint} invalid={overCap} max={cap?.cap} />
          {day}
          <Num label="Projected corpus" unit="₹" value={item.projectedCorpus} onChange={(n) => onPatch({ projectedCorpus: n })} />
        </>
      )}
      {rt === "lumpsum" && (
        <>
          <Num label="Amount" unit="₹" value={item.lumpsum} onChange={(n) => onPatch({ lumpsum: n })} />
          <Num label="Horizon" unit="yrs" value={item.sipTermYears} onChange={(n) => onPatch({ sipTermYears: n })} />
          <Num label="Expected return" unit="% p.a." value={item.expectedReturn} onChange={(n) => onPatch({ expectedReturn: n })} step="0.1" hint={capHint} invalid={overCap} max={cap?.cap} />
          <Num label="Projected value" unit="₹" value={item.projectedCorpus} onChange={(n) => onPatch({ projectedCorpus: n })} />
        </>
      )}
      {rt === "swp" && (
        <>
          <Num label="Corpus" unit="₹" value={item.corpusRequired} onChange={(n) => onPatch({ corpusRequired: n })} />
          <Num label="Monthly withdrawal" unit="₹/mo" value={item.monthlyWithdrawal} onChange={(n) => onPatch({ monthlyWithdrawal: n })} />
          <Num label="Period" unit="months" value={item.swpPeriodMonths} onChange={(n) => onPatch({ swpPeriodMonths: n })} />
          {day}
        </>
      )}
      {rt === "stp" && (
        <>
          <div className="sm:col-span-2">
            <span className="text-2xs font-medium text-muted-foreground">Into scheme</span>
            <div className="mt-1">
              <SchemeAutocomplete
                defaultValue={item.toSchemeName ?? ""}
                plan="regular"
                onClear={() => onPatch({ toSchemeName: "", toSchemeCode: undefined })}
                onSelect={(s) => onPatch({ toSchemeName: s.schemeName, toSchemeCode: s.schemeCode ?? item.toSchemeCode, toAmcName: s.amc ?? undefined, toCategory: mapSchemeCategory(s.category) ?? s.category ?? undefined })}
                placeholder="The scheme the money moves into…"
              />
            </div>
            <SchemeReturns code={item.toSchemeCode} name={item.toSchemeName} />
          </div>
          <Num label="Monthly transfer" unit="₹/mo" value={item.monthlyTransfer} onChange={(n) => onPatch({ monthlyTransfer: n })} />
          <Num label="Instalments" value={item.numInstallments} onChange={(n) => onPatch({ numInstallments: n })} />
          {day}
        </>
      )}

      {rt === "sip_change" && (
        <>
          <Num
            label="New SIP amount"
            unit={`₹${sipFrequencyText(item.sipFrequency)}`}
            value={item.newSipAmount}
            onChange={(n) => onPatch({ newSipAmount: n })}
            hint={itemSipRaised(item) ? `Up by ${inr(itemSipRaised(item)!)}/month` : itemSipReduced(item) ? `Down by ${inr(itemSipReduced(item)!)}/month` : item.sipAmount ? `Now ${inr(item.sipAmount)}${sipFrequencyText(item.sipFrequency)}` : undefined}
          />
          {day}
        </>
      )}

      {(rt === "switch" || rt === "redeem_repurchase") && (
        <div className="sm:col-span-2">
          <span className="text-2xs font-medium text-muted-foreground">{rt === "switch" ? "Switch into" : "Repurchase into"} <span className="text-rose-500">*</span></span>
          <div className="mt-1">
            <SchemeAutocomplete
              defaultValue={item.toSchemeName ?? ""}
              plan="regular"
              onClear={() => onPatch({ toSchemeName: "", toSchemeCode: undefined, toAmcName: undefined, toCategory: undefined })}
              onSelect={(s) =>
                onPatch({
                  toSchemeName: s.schemeName,
                  toSchemeCode: s.schemeCode ?? item.toSchemeCode,
                  toAmcName: s.amc ?? undefined,
                  toCategory: mapSchemeCategory(s.category) ?? s.category ?? undefined,
                  riskRating: riskometerLevel(s.risk?.band),
                })
              }
              placeholder="The scheme the money moves into…"
            />
          </div>
          <SchemeReturns code={item.toSchemeCode} name={item.toSchemeName} />
          {portfolio && rt === "switch" && differentAmc(item.amcName, item.toAmcName) && (
            <p className="mt-1 text-2xs text-warning">
              A switch works only within one AMC.{" "}
              <button type="button" onClick={() => setType("redeem_repurchase")} className="font-semibold underline">Make it Redeem &amp; repurchase</button>
            </p>
          )}
        </div>
      )}
      {leaving && <ExitAmount item={item} held={held} onPatch={onPatch} />}

      {!existing && (goalList.some((g) => g.id) ? (
        <GoalSelect item={item} goals={goalList} onPatch={onPatch} />
      ) : (
      <label className="block">
        <span className="text-2xs font-medium text-muted-foreground">Goal</span>
        <input
          list="proposal-goals"
          value={item.goal ?? ""}
          onChange={(e) => onPatch({ goal: e.target.value || undefined })}
          placeholder={goals[0] ?? "Retirement, child's education…"}
          className="input-base text-sm mt-1"
        />
        <datalist id="proposal-goals">
          {goals.map((g) => <option key={g} value={g} />)}
        </datalist>
      </label>
      ))}
      <div className="sm:col-span-3">
        <Text label="Notes / rationale" value={item.notes ?? ""} onChange={(v) => onPatch({ notes: v })} placeholder={existing ? "Why this change, in a sentence the client would understand." : "Why this scheme, in a sentence the client would understand."} />
      </div>
    </div>
  );
}

/** The holding a switch / redemption acts on — from the client's own book. */
function HoldingPicker({ item, held, onPatch, label }: { item: MF; held: HeldScheme[]; onPatch: (p: Partial<MF>) => void; label: string }) {
  const key = (h: HeldScheme) => `${h.schemeCode ?? h.schemeName}|${h.folioNumber ?? ""}`;
  const current = held.find((h) => h.schemeCode === item.schemeCode && (!item.folioNumber || h.folioNumber === item.folioNumber));
  return (
    <label className="block sm:col-span-2">
      <span className="text-2xs font-medium text-muted-foreground">{label} <span className="text-rose-500">*</span></span>
      <SelectField
        value={current ? key(current) : ""}
        onChange={(e) => {
          const h = held.find((x) => key(x) === e.target.value);
          if (!h) return onPatch({ schemeName: "", schemeCode: undefined, folioNumber: undefined, amcName: undefined, category: undefined });
          onPatch({
            schemeName: h.schemeName,
            amcName: h.amcName ?? undefined,
            schemeCode: h.schemeCode ?? undefined,
            folioNumber: h.folioNumber ?? undefined,
            category: mapSchemeCategory(h.category) ?? h.category ?? undefined,
          });
        }}
        className="input-base text-sm mt-1"
      >
        <option value="">Pick a holding…</option>
        {held.map((h) => (
          <option key={key(h)} value={key(h)}>
            {h.schemeName}{h.folioNumber ? ` · folio ${h.folioNumber}` : ""} · {lakh(h.value)}
          </option>
        ))}
      </SelectField>
    </label>
  );
}

/** The day of the month it runs on: 1 to 28, what the platforms accept. */
function DayField({ label, value, empty, onChange }: { label: string; value?: number; empty: string; onChange: (d: number | undefined) => void }) {
  return (
    <label className="block">
      <span className="text-2xs font-medium text-muted-foreground">{label}</span>
      <SelectField value={value ? String(value) : ""} onChange={(e) => onChange(Number(e.target.value) || undefined)} className="input-base text-sm mt-1">
        <option value="">{empty}</option>
        {Array.from({ length: 28 }, (_, i) => <option key={i + 1} value={String(i + 1)}>{i + 1}</option>)}
      </SelectField>
    </label>
  );
}

/** The running SIP to stop or change — from the client's own SIPs. */
function SipPicker({ item, sips, onPatch, label }: { item: MF; sips: HeldSip[]; onPatch: (p: Partial<MF>) => void; label: string }) {
  return (
    <label className="block sm:col-span-3">
      <span className="text-2xs font-medium text-muted-foreground">{label} <span className="text-rose-500">*</span></span>
      <SelectField
        value={sips.some((s) => s.id === item.sipId) ? item.sipId! : ""}
        onChange={(e) => {
          const s = sips.find((x) => x.id === e.target.value);
          onPatch({
            schemeName: s?.schemeName ?? "",
            schemeCode: s?.schemeCode ?? undefined,
            folioNumber: s?.folioNumber ?? undefined,
            amcName: s?.amcName ?? undefined,
            sipId: s?.id,
            sipAmount: s?.amount,
            sipFrequency: s?.frequency,
            sipDayNow: Number(s?.day) || undefined,
          });
        }}
        className="input-base text-sm mt-1"
      >
        <option value="">Pick a running SIP…</option>
        {sips.map((s) => (
          <option key={s.id} value={s.id}>
            {s.schemeName} · {inr(s.amount)}{sipFrequencyText(s.frequency)}{s.folioNumber ? ` · folio ${s.folioNumber}` : ""}
          </option>
        ))}
      </SelectField>
    </label>
  );
}

/** How much of the holding: an amount, or all of it. */
function ExitAmount({ item, held, onPatch }: { item: MF; held: HeldScheme[]; onPatch: (p: Partial<MF>) => void }) {
  const h = held.find((x) => x.schemeCode === item.schemeCode && (!item.folioNumber || x.folioNumber === item.folioNumber));
  const over = !!h && !item.allUnits && Number(item.amount) > h.value;
  return (
    <div className="space-y-1">
      {!item.allUnits && (
        <Num
          label="Amount"
          unit="₹"
          value={item.amount}
          onChange={(n) => onPatch({ amount: n })}
          hint={h ? `Holding worth ${lakh(h.value)}` : undefined}
          invalid={over}
        />
      )}
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={!!item.allUnits} onChange={(e) => onPatch({ allUnits: e.target.checked || undefined, amount: e.target.checked ? undefined : item.amount })} />
        All units{item.allUnits && h ? ` (about ${lakh(h.value)})` : ""}
      </label>
    </div>
  );
}

/** The client's goals from their record; picking one links the line to it. */
function GoalSelect({ item, goals, onPatch }: { item: MF; goals: SnapshotGoal[]; onPatch: (p: Partial<MF>) => void }) {
  const linked = goals.find((g) => g.id && g.id === item.goalId);
  const [typing, setTyping] = useState(!linked && !!item.goal);
  if (typing) {
    return (
      <label className="block">
        <span className="text-2xs font-medium text-muted-foreground">Goal</span>
        <span className="mt-1 flex gap-1">
          <input value={item.goal ?? ""} onChange={(e) => onPatch({ goal: e.target.value || undefined, goalId: undefined })} placeholder="Retirement, child's education…" className="input-base text-sm w-full" />
          <button type="button" onClick={() => { setTyping(false); onPatch({ goal: undefined, goalId: undefined }); }} className="btn-ghost text-2xs shrink-0">List</button>
        </span>
      </label>
    );
  }
  return (
    <label className="block">
      <span className="text-2xs font-medium text-muted-foreground">Goal</span>
      <SelectField
        value={linked?.id ?? ""}
        onChange={(e) => {
          if (e.target.value === "__other") { setTyping(true); onPatch({ goalId: undefined }); return; }
          const g = goals.find((x) => x.id === e.target.value);
          onPatch({ goalId: g?.id, goal: g?.name });
        }}
        className="input-base text-sm mt-1"
      >
        <option value="">No goal</option>
        {goals.filter((g) => g.id).map((g) => (
          <option key={g.id} value={g.id}>{g.name}{g.targetYear ? ` (${g.targetYear})` : ""}</option>
        ))}
        <option value="__other">Other goal…</option>
      </SelectField>
    </label>
  );
}

/**
 * The insurer, picked from the list of Indian insurers (lib/insurance/insurers);
 * "Other insurer…" types one the list does not have. A name saved before the
 * list existed stays selectable as it was.
 */
function InsurerField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const listed = (INSURERS as readonly string[]).includes(value);
  const [typing, setTyping] = useState(!!value && !listed);
  return (
    <label className="block">
      <span className="text-2xs font-medium text-muted-foreground">Insurer</span>
      {typing ? (
        <span className="mt-1 flex gap-1">
          <input value={value} onChange={(e) => onChange(e.target.value)} placeholder="Insurer name" className="input-base text-sm w-full" autoFocus />
          <button type="button" onClick={() => { setTyping(false); if (!listed) onChange(""); }} className="btn-ghost text-2xs shrink-0">List</button>
        </span>
      ) : (
        <SelectField
          value={listed ? value : ""}
          onChange={(e) => {
            if (e.target.value === "__other") { setTyping(true); onChange(""); }
            else onChange(e.target.value);
          }}
          className="input-base text-sm mt-1"
        >
          <option value="">Select…</option>
          {INSURERS.map((n) => <option key={n} value={n}>{n}</option>)}
          <option value="__other">Other insurer…</option>
        </SelectField>
      )}
    </label>
  );
}

function InsRow({ item, onPatch }: { item: Ins; onPatch: (p: Partial<Ins>) => void }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div className="sm:col-span-2">
        <Text label="Policy name" required value={item.policyName} onChange={(v) => onPatch({ policyName: v })} placeholder="HDFC Life Click 2 Protect Super" />
      </div>
      <InsurerField value={item.insurer ?? ""} onChange={(v) => onPatch({ insurer: v })} />
      <label className="block">
        <span className="text-2xs font-medium text-muted-foreground">Policy type</span>
        <SelectField value={item.policyType ?? ""} onChange={(e) => onPatch({ policyType: (e.target.value || undefined) as any })} className="input-base text-sm mt-1">
          <option value="">Select…</option>
          <option value="term">Term</option>
          <option value="ulip">ULIP</option>
          <option value="endowment">Endowment</option>
          <option value="health">Health</option>
          <option value="money_back">Money-back</option>
          <option value="other">Other</option>
        </SelectField>
      </label>
      <Num label="Sum assured" unit="₹" value={item.sumAssured} onChange={(n) => onPatch({ sumAssured: n })} />
      <Num label="Annual premium" unit="₹" value={item.annualPremium} onChange={(n) => onPatch({ annualPremium: n })} />
      <Num label="Term" unit="yrs" value={item.termYears} onChange={(n) => onPatch({ termYears: n })} />
      <div className="sm:col-span-3">
        <Text label="Notes / rationale" value={item.notes ?? ""} onChange={(v) => onPatch({ notes: v })} placeholder="₹1 cr cover at age 35; critical illness rider recommended." />
      </div>
    </div>
  );
}

function PMSRow({ item, onPatch }: { item: PMS; onPatch: (p: Partial<PMS>) => void }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div className="sm:col-span-2">
        <Text label="Strategy name" required value={item.strategyName} onChange={(v) => onPatch({ strategyName: v })} placeholder="Marcellus Consistent Compounders" />
      </div>
      <Text label="Manager" value={item.manager ?? ""} onChange={(v) => onPatch({ manager: v })} placeholder="Marcellus PMS" />
      <Num label="Min investment" unit="₹" value={item.minInvestment} onChange={(n) => onPatch({ minInvestment: n })} />
      <Num label="Proposed amount" unit="₹" value={item.proposedAmount} onChange={(n) => onPatch({ proposedAmount: n })} />
      <Num label="Expected return" unit="% p.a." value={item.expectedReturn} onChange={(n) => onPatch({ expectedReturn: n })} step="0.1" />
      <Num label="Horizon" unit="yrs" value={item.termYears} onChange={(n) => onPatch({ termYears: n })} />
      <div className="sm:col-span-3">
        <Text label="Notes / rationale" value={item.notes ?? ""} onChange={(v) => onPatch({ notes: v })} placeholder="Suitable for HNI clients with a 5+ year horizon." />
      </div>
    </div>
  );
}

function AIFRow({ item, onPatch }: { item: AIF; onPatch: (p: Partial<AIF>) => void }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div className="sm:col-span-2">
        <Text label="Fund name" required value={item.fundName} onChange={(v) => onPatch({ fundName: v })} placeholder="ICICI Pru Long-Short Fund Series II" />
      </div>
      <Text label="Manager" value={item.manager ?? ""} onChange={(v) => onPatch({ manager: v })} placeholder="ICICI Prudential AIF" />
      <label className="block">
        <span className="text-2xs font-medium text-muted-foreground">Category</span>
        <SelectField value={item.category ?? ""} onChange={(e) => onPatch({ category: (e.target.value || undefined) as any })} className="input-base text-sm mt-1">
          <option value="">Select…</option>
          <option value="cat1">Cat I</option>
          <option value="cat2">Cat II</option>
          <option value="cat3">Cat III</option>
        </SelectField>
      </label>
      <Num label="Min investment" unit="₹" value={item.minInvestment} onChange={(n) => onPatch({ minInvestment: n })} />
      <Num label="Proposed amount" unit="₹" value={item.proposedAmount} onChange={(n) => onPatch({ proposedAmount: n })} />
      <Num label="Lock-in" unit="yrs" value={item.lockInYears} onChange={(n) => onPatch({ lockInYears: n })} />
      <Num label="Target IRR" unit="% p.a." value={item.targetIrr} onChange={(n) => onPatch({ targetIrr: n })} step="0.1" />
      <div className="sm:col-span-3">
        <Text label="Notes / rationale" value={item.notes ?? ""} onChange={(v) => onPatch({ notes: v })} placeholder="₹1 cr minimum; 3-year lock-in; accredited investors only." />
      </div>
    </div>
  );
}

function OtherRow({ item, onPatch }: { item: Other; onPatch: (p: Partial<Other>) => void }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div className="sm:col-span-2">
        <Text label="Product name" required value={item.productName} onChange={(v) => onPatch({ productName: v })} placeholder="Bank FD / Sovereign Gold Bond / NPS Tier-I" />
      </div>
      <Text label="Company / issuer" value={item.company ?? ""} onChange={(v) => onPatch({ company: v })} placeholder="SBI / RBI / NSDL" />
      <Num label="Amount" unit="₹" value={item.amount} onChange={(n) => onPatch({ amount: n })} />
      <Num label="Expected return" unit="% p.a." value={item.expectedReturn} onChange={(n) => onPatch({ expectedReturn: n })} step="0.1" />
      <Num label="Term" unit="yrs" value={item.termYears} onChange={(n) => onPatch({ termYears: n })} />
      <div className="sm:col-span-3">
        <Text label="Notes / rationale" value={item.notes ?? ""} onChange={(v) => onPatch({ notes: v })} placeholder="Why this product suits the client." />
      </div>
    </div>
  );
}

/** The picked scheme's past returns — what the proposal will show the client
 *  (the server fills the saved figures; this only previews them). */
function SchemeReturns({ code, name, sipMonthly }: { code?: string; name?: string; sipMonthly?: number | null }) {
  const [state, setState] = useState<{ code: string; text: string | null; asOf: string | null; perf: any } | null>(null);
  useEffect(() => {
    if (!code) { setState(null); return; }
    let live = true;
    fetch(`/api/mf/schemes/${encodeURIComponent(code)}/returns`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!live) return;
        const p = j?.performance ? reName(j.performance, name ?? null) : null;
        setState({ code, text: performanceText(p), asOf: p && !p.withheld ? p.asOf : null, perf: p });
      })
      .catch(() => live && setState({ code, text: null, asOf: null, perf: null }));
    return () => { live = false; };
  }, [code, name]);
  if (!code || !state || state.code !== code || !state.text) return null;
  return (
    <p className="mt-1 text-2xs text-muted-foreground tabular-nums">
      Past returns: <span className="font-medium text-foreground">{state.text}</span>
      {state.asOf ? ` · NAV as on ${formatDate(state.asOf)}` : ""}
      {sipMonthly !== undefined && sipText(state.perf, sipMonthly) ? (
        <span className="block">SIP: {sipText(state.perf, sipMonthly)}</span>
      ) : null}
    </p>
  );
}
