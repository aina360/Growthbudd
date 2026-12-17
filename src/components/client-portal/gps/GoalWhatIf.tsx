"use client";

/**
 * "What if": the client moves the monthly SIP, a yearly step-up and the
 * assumed return, and sees when the goal is reached — and the path, against
 * today's plan and the target. Nothing changes from here: the one action is a
 * REQUEST to the relationship manager, who sets it up only once the client
 * confirms (a distributor executes, never decides).
 */
import { useMemo, useState, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/button-class";
import { formatMoney } from "@/lib/format";
import { arrivalSentence, projection, verdict, type Plan } from "@/lib/client-portal/goal-gps";
import { GPS, STATE } from "./look";
import { cn } from "@/lib/utils";

type Goal = { id: string; name: string; target: number; targetDate: string; value: number; sip: number; ratePct: number; monthsLeft: number; sipNeeded: number; state: keyof typeof STATE };

const round1 = (n: number) => Math.round(n * 10) / 10;

export function GoalWhatIf({ goal, rmName, canRequest, today }: { goal: Goal; rmName: string | null; canRequest: boolean; today: string }) {
  const from = useMemo(() => new Date(`${today.slice(0, 7)}-01T00:00:00Z`), [today]);
  const start = goal.state === "behind" || goal.state === "not_started" ? Math.max(goal.sip, goal.sipNeeded) : goal.sip;
  const [sip, setSip] = useState(Math.round(start / 500) * 500);
  const [step, setStep] = useState(0);
  const [rate, setRate] = useState(round1(goal.ratePct));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const max = Math.max(10000, Math.ceil((Math.max(goal.sipNeeded, goal.sip) * 2.5) / 5000) * 5000);
  const plan: Plan = { value: goal.value, sip, ratePct: rate, stepUpPct: step };
  const v = verdict(plan, goal.target, goal.monthsLeft);
  const changed = sip !== goal.sip || step > 0;
  const rates = [
    { label: "Cautious", r: round1(Math.max(1, goal.ratePct - 2)) },
    { label: "Expected", r: round1(goal.ratePct) },
    { label: "Hopeful", r: round1(goal.ratePct + 2) },
  ];

  async function ask() {
    setBusy(true); setMsg(null);
    const by = new Date(`${goal.targetDate}T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
    const res = await fetch("/api/client/requests", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "other",
        subject: `SIP for my goal: ${goal.name}`.slice(0, 160),
        description:
          `I would like to discuss a monthly SIP of ${formatMoney(sip, { scale: "full" })}` +
          `${step > 0 ? `, increasing ${step}% every year,` : ""} for my goal "${goal.name}" ` +
          `(${formatMoney(goal.target)} by ${by}). Worked out on the Goals page at an assumed ${rate}% a year. ` +
          `Today the goal gets ${formatMoney(goal.sip, { scale: "full" })} a month.`,
      }),
    });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    setMsg(res.ok
      ? { ok: true, text: `Sent to ${rmName ?? "your relationship manager"}. Nothing changes until you confirm with them.` }
      : { ok: false, text: j.error ?? "Could not send. Please try again." });
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="space-y-5 min-w-0">
        <Slider label="Monthly SIP" value={sip} min={0} max={max} step={500} onChange={setSip} show={formatMoney(sip, { scale: "full" })} />
        <Slider label="Increase it every year by" value={step} min={0} max={20} step={1} onChange={setStep} show={`${step}%`} />
        <div className="space-y-2">
          <div className="text-sm text-muted-foreground">Assumed yearly return</div>
          <div className="inline-flex flex-wrap gap-1 rounded-lg bg-secondary p-1" role="group" aria-label="Assumed yearly return">
            {rates.map((x) => (
              <button
                key={x.label} type="button" aria-pressed={rate === x.r} onClick={() => setRate(x.r)}
                className={cn("rounded-md px-3 py-1.5 text-sm", rate === x.r ? "bg-card shadow-sm font-medium" : "text-muted-foreground")}
              >
                {x.label} · {x.r}%
              </button>
            ))}
          </div>
        </div>

        <div className={cn("rounded-lg p-4", v.state === "behind" ? "bg-warning/10" : "bg-success/10")}>
          <div className="font-semibold">{arrivalSentence(v, from)}</div>
          {v.state === "behind" && v.shortPerMonth > 0 && (
            <div className="text-sm mt-1 text-muted-foreground">
              {formatMoney(v.sipNeeded, { scale: "full" })} a month{step > 0 ? `, rising ${step}% a year,` : ""} gets there on time.
            </div>
          )}
          {v.state !== "behind" && sip > goal.sip && (
            <div className="text-sm mt-1 text-muted-foreground">{formatMoney(sip - goal.sip, { scale: "full" })} a month more than today.</div>
          )}
        </div>

        {canRequest && (
          <div className="space-y-2">
            <button type="button" className={buttonClass("primary", "sm")} disabled={busy || !changed || msg?.ok === true} onClick={ask}>
              {busy ? "Sending…" : `Ask ${rmName ? rmName.split(/\s+/)[0] : "your RM"} to set this up`}
            </button>
            {msg && <p className={msg.ok ? "text-sm text-success" : "text-sm text-destructive"} role="status">{msg.text}</p>}
          </div>
        )}
      </div>

      <div className="min-w-0">
        <PathChart goal={goal} whatIf={plan} from={from} />
      </div>
    </div>
  );
}

function Slider({ label, value, min, max, step, onChange, show }: {
  label: string; value: number; min: number; max: number; step: number; onChange: (n: number) => void; show: string;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-semibold tabular-nums">{show}</span>
      </span>
      <input type="range" className="w-full accent-primary" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

/** Today's plan vs the what-if vs the target, to the target date. */
function PathChart({ goal, whatIf, from }: { goal: Goal; whatIf: Plan; from: Date }) {
  const months = Math.max(12, goal.monthsLeft);
  const base = projection({ value: goal.value, sip: goal.sip, ratePct: goal.ratePct }, months);
  const alt = projection(whatIf, months);
  const W = 420, H = 250, L = 84, R = 10, T = 14, B = 34;
  const top = Math.max(goal.target, ...base.map((p) => p.value), ...alt.map((p) => p.value)) * 1.08 || 1;
  const px = (m: number) => L + ((W - L - R) * m) / months;
  const py = (v: number) => T + (H - T - B) * (1 - v / top);
  const line = (pts: Array<{ month: number; value: number }>) => pts.map((p, i) => `${i ? "L" : "M"}${px(p.month).toFixed(1)},${py(p.value).toFixed(1)}`).join(" ");
  const year = (m: number) => new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + m, 1)).getUTCFullYear();
  const ticks = [0, 0.5, 1].map((f) => Math.round(top * f));
  const yearTicks = Array.from(new Set([0, Math.round(months / 2), months]));
  return (
    <figure className="space-y-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label="Projected value of this goal">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={py(t)} y2={py(t)} stroke={GPS.grid} />
            <text x={L - 8} y={py(t)} textAnchor="end" dominantBaseline="central" fontSize={13} fill={GPS.label} style={{ fontFamily: "inherit" }}>{formatMoney(t, { decimals: 1 })}</text>
          </g>
        ))}
        {yearTicks.map((m) => (
          <text key={m} x={px(m)} y={H - 10} textAnchor={m === 0 ? "start" : m === months ? "end" : "middle"} fontSize={13} fill={GPS.label} style={{ fontFamily: "inherit" }}>{year(m)}</text>
        ))}
        <line x1={L} x2={W - R} y1={py(goal.target)} y2={py(goal.target)} stroke={STATE.reached.ink} strokeWidth={1.5} strokeDasharray="6 5" />
        <path d={line(base)} fill="none" stroke={GPS.muted} strokeWidth={2.5} />
        <path d={line(alt)} fill="none" stroke={GPS.travelled} strokeWidth={3} />
      </svg>
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-2xs text-muted-foreground">
        <Key ink={GPS.muted}>Today&apos;s plan</Key>
        <Key ink={GPS.travelled}>What if</Key>
        <Key ink={STATE.reached.ink} dashed>Target {formatMoney(goal.target)}</Key>
      </figcaption>
    </figure>
  );
}

function Key({ ink, dashed, children }: { ink: string; dashed?: boolean; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width={18} height={6} aria-hidden><line x1={0} x2={18} y1={3} y2={3} stroke={ink} strokeWidth={3} strokeDasharray={dashed ? "4 3" : undefined} /></svg>
      {children}
    </span>
  );
}
