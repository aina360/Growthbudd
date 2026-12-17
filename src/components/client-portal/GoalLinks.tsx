"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { buttonClass } from "@/components/ui/button-class";
import { formatMoney } from "@/lib/format";
import type { GoalLinkTarget } from "@/lib/client-portal/data";

type Row = GoalLinkTarget & { on: boolean; value: string };

export function GoalLinks({ goalId, targets, canEdit }: { goalId: string; targets: GoalLinkTarget[]; canEdit: boolean }) {
  const router = useRouter();
  const initial = useMemo<Row[]>(() => targets.map((t) => ({ ...t, on: t.pct > 0, value: String(t.pct > 0 ? t.pct : Math.min(100, t.free)) })), [targets]);
  const [rows, setRows] = useState<Row[]>(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = JSON.stringify(rows.map((r) => [r.on, r.value])) !== JSON.stringify(initial.map((r) => [r.on, r.value]));

  if (targets.length === 0) return <p className="text-sm text-muted-foreground">No investments on record to link yet.</p>;

  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const counted = rows.reduce((s, r) => s + (r.on && r.kind === "folio" ? r.amount * (Number(r.value) || 0) / 100 : 0), 0);
  const sipCounted = rows.reduce((s, r) => s + (r.on && r.kind === "sip" ? r.amount * (Number(r.value) || 0) / 100 : 0), 0);

  async function save() {
    setBusy(true); setMsg(null);
    const pick = (k: "folio" | "sip") => rows.filter((r) => r.kind === k && r.on).map((r) => ({ id: r.id, pct: Math.min(100, Math.max(0, Number(r.value) || 0)) }));
    const res = await fetch(`/api/client/goals/${goalId}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ folios: pick("folio"), sips: pick("sip") }),
    });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ ok: false, text: j.error ?? "Could not save." }); return; }
    setMsg({ ok: true, text: "Saved. Your goal is updated." });
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <ul className="divide-y">
        {rows.map((r, i) => {
          const blocked = !r.on && r.free <= 0;
          return (
            <li key={`${r.kind}:${r.id}`} className="flex items-center gap-3 py-2.5">
              <input
                type="checkbox" className="size-4" checked={r.on} disabled={!canEdit || blocked}
                aria-label={`Link ${r.label}`}
                onChange={(e) => set(i, { on: e.target.checked, value: e.target.checked && !(Number(r.value) > 0) ? String(Math.min(100, r.free)) : r.value })}
              />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium truncate">{r.label}</div>
                <div className="text-2xs text-muted-foreground">{r.detail} · {formatMoney(r.amount)}{r.kind === "sip" ? " a month" : ""}{blocked ? " · fully linked to other goals" : r.free < 100 ? ` · ${r.free}% free` : ""}</div>
              </div>
              {r.on && (
                <label className="flex items-center gap-1 text-sm shrink-0">
                  <input
                    className="input-base h-8 w-16 text-right" inputMode="decimal" value={r.value} disabled={!canEdit}
                    onChange={(e) => set(i, { value: e.target.value.replace(/[^\d.]/g, "").slice(0, 6) })} aria-label={`Percent of ${r.label}`}
                  />%
                </label>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <div className="text-sm text-muted-foreground">Counts now: <span className="font-medium text-foreground">{formatMoney(counted)}</span> + <span className="font-medium text-foreground">{formatMoney(sipCounted)}</span> a month</div>
        {canEdit && <button type="button" className={buttonClass("primary", "sm")} disabled={busy || !dirty} onClick={save}>{busy ? "Saving…" : "Save links"}</button>}
      </div>
      {msg && <p className={msg.ok ? "text-sm text-success" : "text-sm text-destructive"} role="status">{msg.text}</p>}
    </div>
  );
}
