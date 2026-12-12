"use client";

/**
 * Cost of your hour: what one hour of your time is worth, and what each kind of
 * work in your month costs you. Maths: src/lib/evaluation/cost-of-hour.ts.
 * Words on this screen are meant to be plain; keep them that way.
 */

import { useMemo, useState } from "react";
import {
  ACTIVITIES, BANDS, DEFAULT_COST_OF_HOUR, ROLE_OF, costOfHour, type CostOfHourInputs,
} from "@/lib/evaluation/cost-of-hour";
import { rupeeShort, rupeeWords, rupees } from "@/lib/evaluation/format";
import { costOfHourPayload, costOfHourSummary, scoreSentence } from "@/lib/evaluation/pdf-blocks";
import { LeverageGauge, NumInput, ResultActions, SliderRow, type Prepared } from "./shared";

const BAND_BADGE: Record<string, string> = {
  leveraged: "bg-emerald-100 text-emerald-800 border-emerald-200",
  stretched: "bg-amber-100 text-amber-800 border-amber-200",
  trapped: "bg-rose-100 text-rose-800 border-rose-200",
};

export function CostOfYourHour({ prepared }: { prepared: Prepared }) {
  const [inp, setInp] = useState<CostOfHourInputs>(DEFAULT_COST_OF_HOUR);
  const set = <K extends keyof CostOfHourInputs>(k: K, v: CostOfHourInputs[K]) => setInp((p) => ({ ...p, [k]: v }));
  const setHours = (key: string, h: number) => setInp((p) => ({ ...p, hours: { ...p.hours, [key]: h } }));

  const c = useMemo(() => costOfHour(inp), [inp]);
  const inc = c.income;
  const payload = useMemo(() => costOfHourPayload(inp), [inp]);
  const summary = useMemo(() => costOfHourSummary(inp), [inp]);
  const hasHour = inc.hourValue > 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="text-xl font-semibold">What is your hour worth?</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Your trail income, divided by the hours you work, is what one hour is worth. Then see what each kind of work costs you.
          </p>
        </div>
        <ResultActions payload={payload} summary={summary} prepared={prepared} />
      </div>

      <div className="card-surface p-5 space-y-4">
        <div>
          <h3 className="text-sm font-semibold">Your book</h3>
          <p className="text-xs text-muted-foreground">What your practice earns.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <NumInput label="Assets under management (₹)" value={inp.aum} onChange={(n) => set("aum", n)} step={10_000_000} hint={inp.aum > 0 ? rupeeWords(inp.aum) : undefined} />
          <NumInput label="SIP book (₹ a month)" value={inp.sipBookPerMonth} onChange={(n) => set("sipBookPerMonth", n)} step={100_000} hint={inp.sipBookPerMonth > 0 ? rupeeWords(inp.sipBookPerMonth) : undefined} />
        </div>
        <div className="rounded-lg border border-border/60 px-4">
          <SliderRow label="Average trail you earn" value={inp.trailPct} onChange={(n) => set("trailPct", n)} min={0.1} max={1.5} step={0.05} display={`${inp.trailPct.toFixed(2)}% a year`} />
          <SliderRow label="Hours you plan to work in a month" value={inp.hoursPerMonth} onChange={(n) => set("hoursPerMonth", n)} min={40} max={300} step={1} display={`${inp.hoursPerMonth} hrs`} />
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <Tile label="Yearly income" value={rupeeShort(inc.yearly)} />
          <Tile label="Monthly income" value={rupeeShort(inc.monthly)} />
          <Tile label="One hour is worth" value={hasHour ? rupees(inc.hourValue) : "–"} strong />
        </div>
        <p className="text-xs text-muted-foreground">
          {hasHour ? `${rupeeShort(inc.monthly)} a month spread over ${inp.hoursPerMonth} hours. ` : ""}
          Your current AUM earns {rupeeShort(inc.fromAum)} a year. This year&apos;s new SIPs add about {rupeeShort(inc.fromNewSips)} ({Math.round(inc.sipShare * 100)}% of income) as they build up.
        </p>
      </div>

      <div className="card-surface p-5">
        <h3 className="text-sm font-semibold text-center">Leverage score</h3>
        <LeverageGauge score={c.score} par={c.par} />
        {c.score !== null && c.band ? (
          <div className="text-center space-y-2 -mt-2">
            <span className={`inline-block rounded-full border px-3 py-0.5 text-xs font-semibold ${BAND_BADGE[c.band]}`}>{ROLE_OF[c.band]}</span>
            <p className="text-sm max-w-md mx-auto">{scoreSentence(c.score, c.par, c.band)}</p>
          </div>
        ) : (
          <p className="text-sm text-center text-muted-foreground">Add your hours below to see your score.</p>
        )}
        <p className="text-2xs text-muted-foreground text-center mt-3">
          {BANDS.map((b) => `${b.from}-${b.to} ${b.label}`).join("  ·  ")}  ·  Par for your book: {c.par}
        </p>
        <details className="mt-3 text-xs text-muted-foreground max-w-xl mx-auto">
          <summary className="cursor-pointer text-center">How the score works</summary>
          <p className="mt-2">
            Each kind of work has a weight from 0 to 1 for how much it keeps paying after the hour is over. Selling, building a team and looking after clients weigh most.
            Forms and interruptions weigh least. The score is the weighted share of the hours you enter. Par rises with the size of your book, because a bigger book needs to be run more like a business.
          </p>
        </details>
      </div>

      <div className="card-surface p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Where your hours go</h3>
            <p className="text-xs text-muted-foreground">Hours in a month. Be honest, the score is only as true as these numbers.</p>
          </div>
          <p className={`text-xs tabular-nums ${Math.abs(c.unplaced) < 0.5 ? "text-muted-foreground" : c.unplaced > 0 ? "text-amber-700" : "text-rose-700"}`}>
            {c.allocatedHours} of {inp.hoursPerMonth} hours placed
            {Math.abs(c.unplaced) >= 0.5 && (c.unplaced > 0 ? ` (${Math.round(c.unplaced)} left)` : ` (${Math.round(-c.unplaced)} over)`)}
          </p>
        </div>

        <div className="mt-4 space-y-6">
          {c.groups.map((g) => (
            <section key={g.key}>
              <div className="flex items-baseline justify-between border-b border-border pb-1.5">
                <div>
                  <span className="text-2xs uppercase tracking-wide font-semibold text-primary">{g.title}</span>
                  <span className="text-xs text-muted-foreground ml-2">{g.subtitle}</span>
                </div>
                <div className="text-right">
                  <span className="text-sm font-semibold tabular-nums">{g.hours} hrs</span>
                  {hasHour && <span className="block text-2xs text-muted-foreground tabular-nums">{rupees(g.cost)}</span>}
                </div>
              </div>
              {g.rows.map((r) => {
                const def = ACTIVITIES.find((a) => a.key === r.key)!;
                return (
                  <SliderRow
                    key={r.key}
                    label={r.label}
                    value={r.hours}
                    onChange={(h) => setHours(r.key, h)}
                    min={0}
                    max={def.maxHours}
                    display={`${r.hours}h`}
                    sub={hasHour ? rupees(r.cost) : undefined}
                  />
                );
              })}
            </section>
          ))}
        </div>

        {c.score !== null && (
          <p className={`mt-5 text-sm rounded-md border px-3 py-2 ${c.lowHours > 0 ? "border-amber-200 bg-amber-50/70 text-amber-900" : "border-emerald-200 bg-emerald-50/70 text-emerald-900"}`}>
            {c.lowHours > 0
              ? hasHour
                ? `${c.lowHours} hours a month go on work that pays little once the hour is over. At ${rupees(inc.hourValue)} an hour, that is ${rupees(c.lowCost)} a month. Hand over what you can.`
                : `${c.lowHours} hours a month go on work that pays little once the hour is over. Hand over what you can.`
              : "None of your hours go on low-value work. Keep it that way."}
          </p>
        )}
      </div>
    </div>
  );
}

function Tile({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`rounded-lg border p-3 ${strong ? "bg-primary text-white border-primary" : "bg-secondary/30 border-border"}`}>
      <div className={`text-2xs uppercase tracking-wide font-medium ${strong ? "text-white/80" : "text-muted-foreground"}`}>{label}</div>
      <div className="text-xl font-semibold mt-0.5 tabular-nums">{value}</div>
    </div>
  );
}
