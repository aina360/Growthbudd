"use client";

/**
 * Investments not yet working for a goal, each with a Link button: pick the
 * goal and how much of it, and it is linked at once (the goal's other links
 * are sent with it — the PATCH replaces the goal's whole list).
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { buttonClass } from "@/components/ui/button-class";
import { formatMoney } from "@/lib/format";
import type { GoalGps, GpsFund } from "@/lib/client-portal/goal-gps-data";
import { cn } from "@/lib/utils";

export function FreeFunds({ free, goals, links, canEdit }: {
  free: GpsFund[];
  goals: Array<{ id: string; name: string }>;
  links: GoalGps["links"];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const [goalId, setGoalId] = useState<string | null>(null);
  const [pct, setPct] = useState(100);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  if (free.length === 0) return <p className="text-sm text-muted-foreground">Every investment is working for a goal.</p>;

  async function save(f: GpsFund) {
    if (!goalId) return;
    setBusy(true); setMsg(null);
    const cur = links[goalId] ?? { folios: [], sips: [] };
    const list = f.kind === "folio" ? cur.folios : cur.sips;
    const had = list.find((x) => x.id === f.id)?.pct ?? 0;
    const next = [...list.filter((x) => x.id !== f.id), { id: f.id, pct: Math.min(100, had + pct) }];
    const body = f.kind === "folio" ? { folios: next, sips: cur.sips } : { folios: cur.folios, sips: next };
    const res = await fetch(`/api/client/goals/${goalId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ ok: false, text: j.error ?? "Could not link it." }); return; }
    setMsg({ ok: true, text: `${f.label} now counts for ${goals.find((g) => g.id === goalId)?.name ?? "the goal"}.` });
    setOpen(null);
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <ul className="divide-y">
        {free.map((f) => {
          const key = `${f.kind}:${f.id}`;
          const isOpen = open === key;
          return (
            <li key={key} className="py-3 space-y-3">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium truncate">{f.label}</div>
                  <div className="text-2xs text-muted-foreground truncate">{f.detail}</div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-semibold tabular-nums">{formatMoney((f.amount * f.pct) / 100)}{f.kind === "sip" ? "/mo" : ""}</div>
                  {f.pct < 100 && <div className="text-2xs text-muted-foreground">{f.pct}% free</div>}
                </div>
                {canEdit && goals.length > 0 && (
                  <button
                    type="button" className={buttonClass(isOpen ? "ghost" : "secondary", "sm")}
                    onClick={() => { setOpen(isOpen ? null : key); setGoalId(goals[0].id); setPct(f.pct); setMsg(null); }}
                  >
                    {isOpen ? "Cancel" : "Link"}
                  </button>
                )}
              </div>
              {isOpen && (
                <div className="rounded-lg bg-secondary/70 p-3 space-y-3">
                  <div className="text-sm text-muted-foreground">Which goal is it for?</div>
                  <div className="flex flex-wrap gap-2">
                    {goals.map((g) => (
                      <button
                        key={g.id} type="button" aria-pressed={goalId === g.id} onClick={() => setGoalId(g.id)}
                        className={cn("rounded-full border px-3 py-1 text-sm", goalId === g.id ? "border-primary bg-primary text-primary-foreground" : "bg-card")}
                      >
                        {g.name}
                      </button>
                    ))}
                  </div>
                  <label className="block space-y-1.5">
                    <span className="flex justify-between text-sm"><span className="text-muted-foreground">How much of it</span><span className="font-semibold tabular-nums">{pct}% · {formatMoney((f.amount * pct) / 100)}</span></span>
                    <input type="range" className="w-full accent-primary" min={1} max={f.pct} step={1} value={pct} onChange={(e) => setPct(Number(e.target.value))} />
                  </label>
                  <button type="button" className={buttonClass("primary", "sm")} disabled={busy || !goalId} onClick={() => save(f)}>
                    {busy ? "Linking…" : "Link to goal"}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {msg && <p className={msg.ok ? "text-sm text-success" : "text-sm text-destructive"} role="status">{msg.text}</p>}
    </div>
  );
}
