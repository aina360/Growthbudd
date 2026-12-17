"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { buttonClass } from "@/components/ui/button-class";
import { DateField } from "@/components/ui/DateField";
import { CLIENT_GOAL_CATEGORIES, GOAL_CATEGORY_LABEL } from "@/lib/client-portal/core";

export function NewGoalForm() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<string>("child_education");
  const [cost, setCost] = useState("");
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return <button type="button" className={buttonClass("primary", "sm")} onClick={() => setOpen(true)}>Add a goal</button>;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    const res = await fetch("/api/client/goals", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: name.trim(), category, costToday: Number(cost.replace(/[^\d.]/g, "")), targetDate: date }),
    });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setError(j.error ?? "Could not save."); return; }
    router.push(`/client/goals/${j.id}`);
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Add a goal">
      <form onSubmit={save} className="card-surface w-full max-w-md p-5 space-y-4">
        <h2 className="text-lg font-semibold">Add a goal</h2>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">What is it for?</span>
          <select className="input-base w-full" value={category} onChange={(e) => setCategory(e.target.value)}>
            {CLIENT_GOAL_CATEGORIES.map((c) => <option key={c} value={c}>{GOAL_CATEGORY_LABEL[c]}</option>)}
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Name</span>
          <input className="input-base w-full" value={name} onChange={(e) => setName(e.target.value)} placeholder="Aarav's college" required maxLength={80} />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">What it would cost today (₹)</span>
          <input className="input-base w-full" value={cost} onChange={(e) => setCost(e.target.value)} inputMode="numeric" placeholder="25,00,000" required />
        </label>
        <div className="space-y-1.5">
          <span className="text-sm font-medium">When do you need it?</span>
          <DateField value={date} onChange={(e) => setDate(e.target.value)} min={new Date().toISOString().slice(0, 10)} />
        </div>
        <p className="text-2xs text-muted-foreground">We grow today's cost by 6% a year for inflation. Your relationship manager will see this goal.</p>
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={buttonClass("ghost", "md")} onClick={() => setOpen(false)}>Cancel</button>
          <button type="submit" className={buttonClass("primary", "md")} disabled={busy || !name.trim() || !cost || !date}>{busy ? "Saving…" : "Save goal"}</button>
        </div>
      </form>
    </div>
  );
}
