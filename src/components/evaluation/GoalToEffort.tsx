"use client";

/**
 * Goal to effort: a multi-year SIP and AUM goal turned into client meetings a
 * week and RMs needed. Maths: src/lib/evaluation/goal-to-effort.ts. Every
 * assumption is an input. Words on this screen are meant to be plain.
 */

import { useMemo, useState } from "react";
import {
  DEFAULT_GOAL_TO_EFFORT, goalToEffort, type GoalToEffortInputs,
} from "@/lib/evaluation/goal-to-effort";
import { count, rupeeShort, rupeeWords } from "@/lib/evaluation/format";
import { goalToEffortPayload, goalToEffortSummary } from "@/lib/evaluation/pdf-blocks";
import { NumInput, ResultActions, type Prepared } from "./shared";

export function GoalToEffort({ prepared }: { prepared: Prepared }) {
  const [inp, setInp] = useState<GoalToEffortInputs>(DEFAULT_GOAL_TO_EFFORT);
  const set = <K extends keyof GoalToEffortInputs>(k: K) => (v: number) => setInp((p) => ({ ...p, [k]: v }));

  const r = useMemo(() => goalToEffort(inp), [inp]);
  const payload = useMemo(() => goalToEffortPayload(inp), [inp]);
  const summary = useMemo(() => goalToEffortSummary(inp), [inp]);
  const words = (n: number) => (n > 0 ? rupeeWords(n) : undefined);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="text-xl font-semibold">From goal to effort</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Turn your AUM and SIP goal into two numbers that run your week: client meetings and relationship managers (RMs).
            Targets are easy to set and hard to staff. This shows the team your goal needs, and the gap with the team you have.
            You can change every number.
          </p>
        </div>
        <ResultActions payload={payload} summary={summary} prepared={prepared} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] items-start">
        {/* Inputs */}
        <div className="space-y-4">
          <Card n="01" title="General">
            <NumInput label="Years to reach the goal" value={inp.years} onChange={set("years")} min={1} max={30} />
            <NumInput label="Working weeks in a year" value={inp.weeksPerYear} onChange={set("weeksPerYear")} min={1} max={52} />
          </Card>
          <Card n="02" title="SIP goal">
            <NumInput label="SIP book today (₹ a month)" value={inp.currentSip} onChange={set("currentSip")} step={1_000_000} hint={words(inp.currentSip)} />
            <NumInput label="SIP book you want (₹ a month)" value={inp.targetSip} onChange={set("targetSip")} step={1_000_000} hint={words(inp.targetSip)} />
            <NumInput label="Average new SIP amount (₹ a month)" value={inp.sipTicket} onChange={set("sipTicket")} step={500} hint={words(inp.sipTicket)} />
            <NumInput label="Meetings to get one SIP client" value={inp.meetingsPerSipClient} onChange={set("meetingsPerSipClient")} step={0.5} />
            <NumInput label="SIPs that stop each year" value={inp.sipStopPct} onChange={set("sipStopPct")} suffix="%" max={100} />
          </Card>
          <Card n="03" title="AUM goal (lumpsum)">
            <NumInput label="AUM today (₹)" value={inp.currentAum} onChange={set("currentAum")} step={100_000_000} hint={words(inp.currentAum)} />
            <NumInput label="AUM you want (₹)" value={inp.targetAum} onChange={set("targetAum")} step={100_000_000} hint={words(inp.targetAum)} />
            <NumInput label="Market growth a year" value={inp.marketPct} onChange={set("marketPct")} suffix="%" max={50} />
            <NumInput label="Redemptions a year" value={inp.redemptionPct} onChange={set("redemptionPct")} suffix="%" max={100} />
            <NumInput label="Average lumpsum amount (₹)" value={inp.lumpsumTicket} onChange={set("lumpsumTicket")} step={100_000} hint={words(inp.lumpsumTicket)} />
            <NumInput label="Meetings to close one lumpsum deal" value={inp.meetingsPerDeal} onChange={set("meetingsPerDeal")} step={0.5} hint="Selling takes meetings. Better pitching and closing brings this down." />
          </Card>
          <Card n="04" title="Your team">
            <NumInput label="Meetings one RM does in a week" value={inp.meetingsPerRmWeek} onChange={set("meetingsPerRmWeek")} />
            <NumInput label="Share that is sales meetings" value={inp.productivityPct} onChange={set("productivityPct")} suffix="%" max={100} hint="The rest goes on service, follow-ups and office work. Taking service off the RM raises this." />
            <NumInput label="RMs you have today" value={inp.rmsToday} onChange={set("rmsToday")} />
          </Card>
        </div>

        {/* Results */}
        <div className="space-y-5 min-w-0">
          {!r.ok ? (
            <div className="card-surface p-5 border-amber-200 bg-amber-50/60 text-sm text-amber-900">{r.reason}</div>
          ) : (
            <>
              <div className="rounded-xl bg-primary text-white p-6">
                <p className="text-2xs uppercase tracking-wide text-white/70 font-semibold">The answer</p>
                <div className="mt-3 grid grid-cols-2 gap-4">
                  <div>
                    <div className="text-4xl sm:text-5xl font-bold tabular-nums">{count(r.plan.meetingsPerWeek)}</div>
                    <div className="text-xs text-white/80 mt-1">client meetings a week</div>
                  </div>
                  <div>
                    <div className="text-4xl sm:text-5xl font-bold tabular-nums">{count(r.plan.rmsNeeded)}</div>
                    <div className="text-xs text-white/80 mt-1">RMs needed</div>
                  </div>
                </div>
                <p className="mt-4 text-sm font-medium">
                  {r.hire > 0
                    ? <>You have {count(inp.rmsToday)} today. Hire {count(r.hire)} more to keep this pace.</>
                    : <>You have {count(inp.rmsToday)} today. That is enough for this goal.</>}
                </p>
                <p className="mt-1 text-xs text-white/70">
                  That is {count(r.plan.newSipClients)} new SIP clients ({rupeeShort(r.plan.sipToAdd)} of new monthly SIPs) and {count(r.plan.lumpsumDeals)} lumpsum deals ({rupeeShort(r.plan.aumToRaise)} raised), spread over {inp.years} {inp.years === 1 ? "year" : "years"}.
                </p>
              </div>

              <section className="card-surface p-5">
                <h3 className="text-sm font-semibold">Same goal, three situations</h3>
                <p className="text-xs text-muted-foreground mt-1">
                  If the tough case needs far more people than you can hire, the goal is at risk.
                </p>
                <div className="grid gap-3 sm:grid-cols-3 mt-3">
                  {r.scenarios.map((s) => (
                    <div key={s.key} className={`rounded-lg border p-3 text-center ${s.key === "yours" ? "border-primary bg-primary/5" : "border-border"}`}>
                      <div className={`text-2xs uppercase tracking-wide font-semibold ${s.key === "tough" ? "text-rose-700" : s.key === "good" ? "text-emerald-700" : "text-primary"}`}>{s.label}</div>
                      <div className="text-3xl font-bold tabular-nums mt-1">{count(s.rmsNeeded)}</div>
                      <div className="text-xs text-muted-foreground">RMs</div>
                      <div className="text-2xs text-muted-foreground mt-1 tabular-nums">{count(s.meetingsPerWeek)} meetings a week</div>
                      <div className="text-2xs text-muted-foreground mt-2">{s.blurb}</div>
                    </div>
                  ))}
                </div>
              </section>

              <section className="card-surface p-5">
                <h3 className="text-sm font-semibold">What cuts the effort</h3>
                <p className="text-xs text-muted-foreground mt-1">
                  Each line changes one thing and shows the RMs you would then need. The biggest saving is first.
                  Green means less effort than your plan. Grey means no change.
                </p>
                <ul className="mt-3 divide-y divide-border/60">
                  {r.levers.map((l, i) => (
                    <li key={l.key} className="flex items-center gap-3 py-2.5">
                      <span className="text-xs text-muted-foreground w-4 tabular-nums">{i + 1}</span>
                      <span className="text-sm flex-1">{l.label}</span>
                      <span className="text-right shrink-0">
                        <span className={`block text-sm font-semibold tabular-nums ${l.rmsSaved > 0 ? "text-emerald-700" : "text-muted-foreground"}`}>
                          {count(l.rmsNeeded)} RMs{l.rmsSaved > 0 ? ` (${count(l.rmsSaved)} fewer)` : ""}
                        </span>
                        <span className={`block text-2xs tabular-nums ${l.meetingsSaved > 0.05 ? "text-emerald-700" : "text-muted-foreground"}`}>
                          {count(l.meetingsPerWeek)} a week{l.meetingsSaved > 0.05 ? ` (${count(l.meetingsSaved)} fewer)` : ""}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>

              <section className="card-surface p-5">
                <h3 className="text-sm font-semibold">Year by year</h3>
                <p className="text-xs text-muted-foreground mt-1">
                  Where you should be at the end of each year if you keep a steady pace. Use it to check if you are on track. It is a straight-line plan, not a forecast.
                </p>
                <div className="overflow-x-auto mt-3">
                  <table className="table-raw w-full text-sm border-collapse">
                    <thead>
                      <tr className="text-2xs uppercase tracking-wide text-muted-foreground">
                        <th className="text-left font-semibold py-1.5 pr-3 border-b border-border">Year</th>
                        <th className="text-right font-semibold py-1.5 px-3 border-b border-border">Meetings done</th>
                        <th className="text-right font-semibold py-1.5 px-3 border-b border-border">New SIP clients</th>
                        <th className="text-right font-semibold py-1.5 pl-3 border-b border-border">AUM raised</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.years.map((y) => (
                        <tr key={y.year}>
                          <td className="py-1.5 pr-3 border-b border-border/50 font-medium">Year {y.year}</td>
                          <td className="py-1.5 px-3 border-b border-border/50 text-right tabular-nums">{count(y.meetings)}</td>
                          <td className="py-1.5 px-3 border-b border-border/50 text-right tabular-nums">{count(y.newSipClients)}</td>
                          <td className="py-1.5 pl-3 border-b border-border/50 text-right tabular-nums">{rupeeShort(y.aumRaised)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-2xs text-muted-foreground mt-3">The result is only as good as the numbers you enter.</p>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Card({ n, title, children }: { n: string; title: string; children: React.ReactNode }) {
  return (
    <section className="card-surface p-4 space-y-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide flex items-center gap-2">
        <span className="text-primary tabular-nums">{n}</span> {title}
      </h3>
      {children}
    </section>
  );
}
