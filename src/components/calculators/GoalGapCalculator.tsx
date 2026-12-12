"use client";

/**
 * Goal Gap — SIP increase vs step-up. For a client who already has a portfolio
 * and a running SIP: the flat SIP needed for the goal, how far the current SIP
 * must rise, the step-up that closes the gap, how long each plan takes, and a
 * year-by-year comparison to talk through in a review meeting.
 * Math: src/lib/calculators/goal-gap.ts (effective monthly rate, SIP at the
 * start of each month, step-up at the start of each year — the SIP suite's
 * convention). Returns are an ASSUMPTION and are said to be so on screen.
 */

import { useMemo, useState } from "react";
import { formatDuration, goalGap, type Strategy } from "@/lib/calculators/goal-gap";
import { inr, fmtPct, NumberField, Stat, Table, Insight, Section } from "./ui";
import { CHART_SERIES } from "@/lib/dashboard/chart-palette";
import { CalcChart } from "./CalcChart";
import { inrShort } from "./charts";
import { ClientField, PreparedFor, ReportSwitch, SUITE_COLORS, YearTableWrap, type ReportView } from "./sip-suite-ui";

const STRATEGY_COLORS = {
  current: SUITE_COLORS[2],
  normal: SUITE_COLORS[0],
  stepFromCurrent: SUITE_COLORS[1],
  stepChosen: CHART_SERIES[3],
} as const;

function stepLabel(pct: number): string {
  return pct > 0 ? `${fmtPct(pct)} a year` : "None (flat)";
}

export function GoalGapCalculator() {
  const [clientName, setClientName] = useState("");
  const [portfolio, setPortfolio] = useState(1000000);
  const [currentSip, setCurrentSip] = useState(5000);
  const [target, setTarget] = useState(10000000);
  const [years, setYears] = useState(15);
  const [ratePct, setRatePct] = useState(12);
  const [stepUpPct, setStepUpPct] = useState(10);
  const [view, setView] = useState<ReportView>("detailed");

  const res = useMemo(
    () => goalGap({ portfolio, currentSip, target, years, ratePct, stepUpPct }),
    [portfolio, currentSip, target, years, ratePct, stepUpPct],
  );

  const ready = res.years > 0 && target > 0;
  const { current, normal, stepFromCurrent, stepChosen } = res.strategies;
  const goalText = inrShort(target);
  const who = clientName.trim() || "the client";
  const plans: Strategy[] = [current, normal, ...(stepFromCurrent ? [stepFromCurrent] : []), stepChosen];

  return (
    <div className="card-surface p-5 space-y-5">
      <div>
        <h2 className="text-base font-semibold">Goal Gap — SIP Increase vs Step-up</h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          The client has a portfolio and a SIP running. What does it take to reach the goal — a bigger SIP, or a SIP that grows every year?
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <ClientField value={clientName} onChange={setClientName} />
        <NumberField label="Existing portfolio (₹)" value={portfolio} setValue={setPortfolio} step={50000} />
        <NumberField label="Current monthly SIP (₹)" value={currentSip} setValue={setCurrentSip} step={500} />
        <NumberField label="Goal corpus (₹)" value={target} setValue={setTarget} step={500000} />
        <NumberField label="Years to the goal" value={years} setValue={setYears} step={1} />
        <NumberField label="Assumed return (% a year)" value={ratePct} setValue={setRatePct} step={0.5} />
        <NumberField label="Yearly step-up to test (%)" value={stepUpPct} setValue={setStepUpPct} step={1} />
        <ReportSwitch value={view} onChange={setView} />
      </div>

      <PreparedFor name={clientName}>
        {inr(portfolio)} invested, {inr(currentSip)}/month, goal {goalText} in {res.years} years
      </PreparedFor>

      <Insight tone="amber">
        Every figure here assumes the portfolio and the SIPs earn <strong>{fmtPct(ratePct)} a year</strong>. That is an assumption
        to explain the plan, <strong>not a promise</strong> — returns are not guaranteed, change every year and can be lower
        (or negative) over a few years. The last table shows the same plan at other returns.
      </Insight>

      {!ready ? (
        <Insight tone="rose">Enter a goal corpus above zero and at least one year to see the plan.</Insight>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Goal" value={`${inr(target)}`} tone="cyan" />
            <Stat label={`Portfolio alone in ${res.years} yrs`} value={inr(res.portfolioAtHorizon)} />
            <Stat label="Gap the SIP must build" value={res.portfolioCovers ? "None" : inr(res.gap)} tone={res.portfolioCovers ? "emerald" : "amber"} />
            <Stat
              label="Current SIP reaches the goal in"
              value={formatDuration(current.monthsToGoal)}
              tone={current.onTrack ? "emerald" : "rose"}
            />
          </div>

          {res.portfolioCovers && (
            <Insight tone="emerald">
              At {fmtPct(ratePct)}, the existing portfolio alone grows to {inr(res.portfolioAtHorizon)} in {res.years} years — more than the
              goal. No extra SIP is needed on these assumptions.
            </Insight>
          )}

          {!res.portfolioCovers && (
            <Insight tone={current.onTrack ? "emerald" : "amber"}>
              If {who} just carries on with {inr(currentSip)}/month, the portfolio and SIP together grow to{" "}
              <strong>{inr(current.corpusAtHorizon)}</strong> in {res.years} years —{" "}
              {current.onTrack ? (
                <>the goal of {goalText} is met.</>
              ) : (
                <>
                  <strong>{inr(-current.surplus)} short</strong> of {goalText}. At this pace the goal is reached in{" "}
                  <strong>{formatDuration(current.monthsToGoal)}</strong>, not {res.years} years.
                </>
              )}
            </Insight>
          )}

          {!res.portfolioCovers && (
            <>
              <Section n={1} title="Normal SIP — a flat monthly SIP for the goal">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <Stat label="Monthly SIP needed" value={inr(res.normalSip)} tone="cyan" />
                  <Stat label="Current SIP" value={inr(currentSip)} />
                  <Stat label="Increase needed" value={res.currentIsEnough ? "None" : `+ ${inr(res.sipIncrease)}`} tone={res.currentIsEnough ? "emerald" : "amber"} />
                  <Stat
                    label="Increase, as % of today's SIP"
                    value={res.sipIncreasePct == null ? "—" : res.currentIsEnough ? "0%" : `${res.sipIncreasePct.toFixed(0)}%`}
                  />
                </div>
                <Insight tone="cyan">
                  With the {inr(portfolio)} portfolio growing on its own to {inr(res.portfolioAtHorizon)}, the SIP has to build the remaining{" "}
                  {inr(res.gap)}. That needs <strong>{inr(res.normalSip)} every month for {res.years} years</strong>
                  {res.currentIsEnough ? (
                    <>; the current {inr(currentSip)} is already enough.</>
                  ) : (
                    <>
                      {" "}— so the existing {inr(currentSip)} SIP should be <strong>increased by {inr(res.sipIncrease)}</strong> to{" "}
                      <strong>{inr(res.normalSip)}</strong>, from the very first month.
                    </>
                  )}
                </Insight>
              </Section>

              <Section n={2} title="Step-up SIP — start low, raise it every year">
                <div className="grid md:grid-cols-2 gap-3">
                  <div className="border rounded-md p-3 space-y-2">
                    <div className="text-xs font-semibold">A · Keep today&rsquo;s {inr(currentSip)} as the start</div>
                    {stepFromCurrent && res.stepUpRounded != null ? (
                      <>
                        <div className="grid grid-cols-2 gap-2">
                          <Stat label="Yearly step-up needed" value={res.stepUpRounded === 0 ? "None" : fmtPct(res.stepUpRounded)} tone="cyan" />
                          <Stat label="Reaches the goal in" value={formatDuration(stepFromCurrent.monthsToGoal)} tone="emerald" />
                          <Stat label="SIP in the last year" value={`${inr(stepFromCurrent.finalYearSip)}/mo`} />
                          <Stat label="SIP paid till the goal" value={inr(stepFromCurrent.sipToGoal)} />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Exactly {res.stepUpExact == null ? "—" : `${res.stepUpExact.toFixed(2)}%`} a year would do it; rounded up to a whole{" "}
                          {fmtPct(res.stepUpRounded)} so the plan stays practical.
                        </p>
                      </>
                    ) : (
                      <Insight tone="rose">
                        {currentSip > 0
                          ? "No yearly step-up up to 100% closes the gap from this starting SIP in this time. Raise the starting SIP (option B), add a lumpsum or allow more years."
                          : "There is no current SIP to step up. Use option B to find a starting SIP."}
                      </Insight>
                    )}
                  </div>

                  <div className="border rounded-md p-3 space-y-2">
                    <div className="text-xs font-semibold">B · Pick the yearly step-up ({fmtPct(stepUpPct)}) and find the start</div>
                    <div className="grid grid-cols-2 gap-2">
                      <Stat label="Starting SIP needed" value={`${inr(res.stepUpStartSip)}/mo`} tone="cyan" />
                      <Stat label="Reaches the goal in" value={formatDuration(stepChosen.monthsToGoal)} tone="emerald" />
                      <Stat label="SIP in the last year" value={`${inr(stepChosen.finalYearSip)}/mo`} />
                      <Stat label="SIP paid till the goal" value={inr(stepChosen.sipToGoal)} />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {res.stepUpStartSip <= currentSip
                        ? `The current ${inr(currentSip)} already covers this start, so no increase is needed today.`
                        : `That is ${inr(res.stepUpStartSip - currentSip)} more than today's ${inr(currentSip)} to begin with — against ${inr(res.sipIncrease)} more for a flat SIP.`}
                    </p>
                  </div>
                </div>
                <Insight tone="cyan">
                  A step-up asks less at the start and more later, in line with a rising income. {who === "the client" ? "The client" : who} pays{" "}
                  {inr(stepChosen.startSip)} now against {inr(res.normalSip)} for a flat SIP, and reaches {inr(stepChosen.finalYearSip)} a
                  month by year {res.years} (at {fmtPct(stepUpPct)} a year). The catch: a step-up SIP pays in more in total, because the later
                  instalments are larger. The comparison below puts the numbers side by side.
                </Insight>
              </Section>

              <Section n={3} title="Comparison — which plan, how much, how long">
                <Table
                  head={["Plan", "Starting SIP / month", "Yearly step-up", "SIP in the last year", "Time to the goal", "SIP paid till the goal", "Corpus in " + res.years + " yrs"]}
                  rows={plans.map((p) => [
                    p.label,
                    inr(p.startSip),
                    stepLabel(p.stepUpPct),
                    inr(p.finalYearSip),
                    formatDuration(p.monthsToGoal),
                    inr(p.sipToGoal),
                    inr(p.corpusAtHorizon),
                  ])}
                />
                <p className="text-xs text-muted-foreground">
                  The {inr(portfolio)} portfolio is the same in every plan and is not counted in &ldquo;SIP paid&rdquo;. Corpus = the portfolio plus the
                  SIP leg, in {res.years} years at {fmtPct(ratePct)}.
                </p>
                <Insight tone="emerald">
                  To reach <strong>{goalText}</strong> in {res.years} years, {who} can raise the SIP once to <strong>{inr(res.normalSip)}</strong>
                  {" "}({inr(normal.sipToGoal)} of SIP in all)
                  {stepFromCurrent && res.stepUpRounded != null && res.stepUpRounded > 0 && (
                    <>, or keep {inr(currentSip)} and add <strong>{fmtPct(res.stepUpRounded)}</strong> every year ({inr(stepFromCurrent.sipToGoal)} in all)</>
                  )}
                  , or start at <strong>{inr(stepChosen.startSip)}</strong> and step up <strong>{fmtPct(stepUpPct)}</strong> a year (
                  {inr(stepChosen.sipToGoal)} in all). Doing nothing reaches it in {formatDuration(current.monthsToGoal)}.
                </Insight>
              </Section>
            </>
          )}

          {view === "detailed" && current.rows.length > 1 && (
            <Section n={4} title="Year-wise projection">
              <CalcChart
                data={current.rows.map((r, i) => ({
                  year: r.year,
                  current: r.total,
                  normal: normal.rows[i]?.total ?? 0,
                  ...(stepFromCurrent ? { stepA: stepFromCurrent.rows[i]?.total ?? 0 } : {}),
                  stepB: stepChosen.rows[i]?.total ?? 0,
                }))}
                xKey="year"
                series={[
                  { key: "current", name: "Current SIP", color: STRATEGY_COLORS.current },
                  { key: "normal", name: "Normal SIP, raised", color: STRATEGY_COLORS.normal },
                  ...(stepFromCurrent ? [{ key: "stepA", name: "Step-up from current SIP", color: STRATEGY_COLORS.stepFromCurrent }] : []),
                  { key: "stepB", name: "Step-up, new start", color: STRATEGY_COLORS.stepChosen },
                ]}
              />
              <YearTableWrap>
                <Table
                  head={[
                    "Year",
                    "Portfolio value",
                    "Current SIP / mo",
                    "Corpus (current SIP)",
                    "Normal SIP / mo",
                    "Corpus (normal SIP)",
                    ...(stepFromCurrent ? ["Step-up A: SIP / mo", "Corpus (step-up A)"] : []),
                    "Step-up B: SIP / mo",
                    "Corpus (step-up B)",
                  ]}
                  rows={current.rows.map((r, i) => [
                    `${r.year}`,
                    inr(r.portfolioValue),
                    inr(r.monthly),
                    inr(r.total),
                    inr(normal.rows[i]?.monthly ?? 0),
                    inr(normal.rows[i]?.total ?? 0),
                    ...(stepFromCurrent ? [inr(stepFromCurrent.rows[i]?.monthly ?? 0), inr(stepFromCurrent.rows[i]?.total ?? 0)] : []),
                    inr(stepChosen.rows[i]?.monthly ?? 0),
                    inr(stepChosen.rows[i]?.total ?? 0),
                  ])}
                  highlightLastRow
                />
              </YearTableWrap>
              <p className="text-xs text-muted-foreground">
                Corpus = the existing portfolio plus the SIP, at the end of each year. The goal is {inr(target)}. A SIP is paid at the start
                of each month; a step-up takes effect at the start of each new year.
              </p>
            </Section>
          )}

          <Section n={view === "detailed" ? 5 : 4} title="What if the return is different?">
            <Table
              head={["Assumed return", "Flat SIP needed", `Start SIP with ${fmtPct(stepUpPct)} step-up`, `Corpus from current SIP in ${res.years} yrs`]}
              rows={res.sensitivity.map((s) => [
                fmtPct(s.ratePct) + (s.ratePct === ratePct ? " (used above)" : ""),
                s.normalSip > 0 ? inr(s.normalSip) : "None needed",
                s.stepUpStartSip > 0 ? inr(s.stepUpStartSip) : "None needed",
                inr(s.currentCorpus),
              ])}
            />
            <p className="text-xs text-muted-foreground">
              A lower return means a bigger SIP for the same goal. Plan with a return you are comfortable explaining, and review the SIP
              yearly rather than rely on one number.
            </p>
          </Section>
        </>
      )}

      <p className="text-2xs text-muted-foreground">
        Illustration only. The assumed return is not guaranteed and actual returns will differ; mutual fund investments are subject to
        market risks. Taxes, exit loads and expenses are not deducted. Not investment advice.
      </p>
    </div>
  );
}
