"use client";

/**
 * The Diagnostic result (both levels): a gauge and headline, one card for each of the
 * three systems, and the scenarios that still lean on memory, grouped by system.
 * Presentation only; every figure comes from scoreDiagnostic.
 */

import { useState, type ReactNode } from "react";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import {
  type Band, type DiagnosticResult, type WeakSpot, BAND_HEADLINE, BAND_LABEL, BAND_LINE, BAND_TAGLINE, OPTION_LETTERS,
} from "@/lib/evaluation/diagnostic";

const TONE: Record<Band, BadgeTone> = { automatic: "success", partial: "warning", memory: "danger" };
const STROKE: Record<Band, string> = { automatic: "stroke-emerald-600", partial: "stroke-amber-500", memory: "stroke-rose-500" };
const WASH: Record<Band, string> = {
  automatic: "bg-emerald-50 text-emerald-900",
  partial: "bg-amber-50 text-amber-900",
  memory: "bg-rose-50 text-rose-900",
};
const TOP: Record<Band, string> = { automatic: "border-t-emerald-600", partial: "border-t-amber-500", memory: "border-t-rose-500" };

/** Half circle, filled from the left in proportion to the percentage. */
function Gauge({ pct, band }: { pct: number; band: Band }) {
  const arc = "M 16 104 A 84 84 0 0 1 184 104";
  return (
    <svg viewBox="0 0 200 128" className="w-full max-w-[260px]" role="img" aria-label={`${pct} percent automated`}>
      <path d={arc} pathLength={100} fill="none" strokeWidth="14" strokeLinecap="round" className="stroke-secondary" />
      {pct > 0 && (
        <path d={arc} pathLength={100} fill="none" strokeWidth="14" strokeLinecap="round" strokeDasharray={`${pct} 100`} className={STROKE[band]} />
      )}
      <text x="100" y="92" textAnchor="middle" className="fill-foreground" style={{ fontSize: 44, fontWeight: 700 }}>{pct}%</text>
      <text x="100" y="114" textAnchor="middle" className="fill-muted-foreground" style={{ fontSize: 10, letterSpacing: 1.4 }}>AUTOMATED</text>
    </svg>
  );
}

/** A small ring with the percentage inside. */
function Ring({ pct, band }: { pct: number; band: Band }) {
  return (
    <svg viewBox="0 0 72 72" className="size-[72px] shrink-0" role="img" aria-label={`${pct} percent automated`}>
      <circle cx="36" cy="36" r="29" fill="none" strokeWidth="8" className="stroke-secondary" />
      {pct > 0 && (
        <circle
          cx="36" cy="36" r="29" fill="none" strokeWidth="8" strokeLinecap="round" pathLength={100}
          strokeDasharray={`${pct} 100`} transform="rotate(-90 36 36)" className={STROKE[band]}
        />
      )}
      <text x="36" y="41" textAnchor="middle" className="fill-foreground" style={{ fontSize: 17, fontWeight: 700 }}>{pct}</text>
    </svg>
  );
}

/** How many weak scenarios a part shows before "Show all". Level 2 can have twenty in a part. */
const SHOWN = 8;

function WeakList({ spots }: { spots: WeakSpot[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? spots : spots.slice(0, SHOWN);
  return (
    <>
      <ul className="mt-1.5 divide-y divide-border">
        {shown.map(({ q, chosen }) => (
          <li key={q.n} className="py-2.5 flex gap-3">
            <span className="text-2xs tabular-nums text-muted-foreground bg-secondary rounded px-1.5 h-5 grid place-items-center shrink-0 mt-0.5">Q{q.n}</span>
            <div className="min-w-0">
              <p className="text-sm font-medium">{q.title}</p>
              <p className="text-xs text-muted-foreground mt-0.5">You chose {OPTION_LETTERS[chosen]}: {q.options[chosen]}</p>
            </div>
          </li>
        ))}
      </ul>
      {spots.length > SHOWN && (
        <button type="button" onClick={() => setAll((v) => !v)} className="text-xs text-primary font-medium mt-1.5 min-h-6 hover:underline">
          {all ? "Show fewer" : `Show all ${spots.length}`}
        </button>
      )}
    </>
  );
}

export function DiagnosticResultView({
  result, level = 1, name, firm, actions,
}: { result: DiagnosticResult; level?: 1 | 2; name: string; firm: string; actions: ReactNode }) {
  const who = [name.trim(), firm.trim()].filter(Boolean).join(" · ");

  return (
    <div className="space-y-4 max-w-4xl">
      {/* Headline */}
      <section className="card-surface p-6 sm:p-7">
        <div className="grid gap-6 sm:grid-cols-[260px_1fr] items-center">
          <div className="flex justify-center"><Gauge pct={result.pct} band={result.band} /></div>
          <div>
            <p className="text-2xs uppercase tracking-wider font-semibold text-muted-foreground">Your result · Level {level} · {result.total} scenarios</p>
            <h2 className="text-2xl font-semibold leading-snug mt-1">{BAND_HEADLINE[result.band]}</h2>
            <p className="text-sm text-muted-foreground mt-2 leading-relaxed">{BAND_LINE[result.band]}</p>
            <div className={`mt-4 rounded-lg px-3.5 py-2.5 text-sm font-medium ${WASH[result.band]}`}>
              <span className="mr-2 align-middle"><Badge tone={TONE[result.band]} raw>{BAND_LABEL[result.band]}</Badge></span>
              {BAND_TAGLINE[result.band]}
            </div>
            {who && <p className="text-2xs text-muted-foreground mt-3">{who}</p>}
          </div>
        </div>
      </section>

      {/* The three systems */}
      <section aria-label="Score for each system" className="grid gap-3 md:grid-cols-3">
        {result.byParam.map((p) => (
          <div key={p.param.key} className={`card-surface p-4 border-t-4 ${TOP[p.band]}`}>
            <div className="flex items-center gap-3">
              <Ring pct={p.pct} band={p.band} />
              <div className="min-w-0">
                <p className="text-sm font-semibold leading-snug">{p.param.name}</p>
                <p className="text-2xs text-muted-foreground mt-0.5">{p.param.tags}</p>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 mt-3 pt-3 border-t border-border">
              <Badge tone={TONE[p.band]} raw>{BAND_LABEL[p.band]}</Badge>
              <span className="text-xs text-muted-foreground tabular-nums">
                {p.pct}% automated · {p.points} / {p.max} points
              </span>
            </div>
          </div>
        ))}
      </section>

      {/* Where it still leans on memory */}
      <section className="card-surface p-6">
        <h3 className="text-sm font-semibold">Where the practice leans most on memory, not systems</h3>
        {result.weakByParam.length === 0 ? (
          <p className="text-sm text-muted-foreground mt-2">You did not answer A or B anywhere. Nothing here depends only on memory.</p>
        ) : (
          <div className="mt-3 space-y-5">
            {result.weakByParam.map(({ param, spots }) => (
              <div key={param.key}>
                <p className="text-2xs uppercase tracking-wide text-muted-foreground font-medium">
                  {param.name} <span className="normal-case tracking-normal">· {param.tags}</span>
                </p>
                <WeakList spots={spots} />
              </div>
            ))}
          </div>
        )}
        <p className="text-2xs text-muted-foreground mt-4">
          Each answer is worth 1 to 4 points. The % automated counts the points above the minimum. 75% and above is fully automated, 40% to 74% is partly automated, below 40% is running on memory.
        </p>
      </section>

      {actions}
    </div>
  );
}
