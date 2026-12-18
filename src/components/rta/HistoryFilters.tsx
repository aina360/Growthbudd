"use client";

/**
 * The History tab's filter row: registrar, file type, a date range and a
 * search, applied together with Search (as in the firm's old back office).
 * Everything lives in the URL, so a filtered view can be bookmarked or shared.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { DateField } from "@/components/ui/DateField";
import { buttonClass } from "@/components/ui/button-class";
import { REPORT_GROUPS } from "@/lib/rta/report-codes";

type F = { registrar: string; group: string; from: string; to: string; q: string; per: number };

function Seg({ label, value, items, onChange }: { label: string; value: string; items: Array<{ key: string; label: string }>; onChange: (v: string) => void }) {
  return (
    <div>
      <div className="text-sm font-medium mb-1">{label}</div>
      <div role="group" aria-label={label} className="inline-flex flex-wrap overflow-hidden rounded-lg border border-border">
        {items.map((it, i) => (
          <button
            key={it.key}
            type="button"
            aria-pressed={value === it.key}
            onClick={() => onChange(it.key)}
            className={`px-3 py-1.5 text-sm ${i ? "border-l border-border" : ""} ${
              value === it.key ? "bg-primary/10 font-medium text-primary" : "bg-card text-foreground hover:bg-secondary"
            }`}
          >
            {it.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function HistoryFilters({ initial }: { initial: F }) {
  const router = useRouter();
  const [f, setF] = useState<F>(initial);
  const set = (patch: Partial<F>) => setF((p) => ({ ...p, ...patch }));

  function apply(e?: React.FormEvent) {
    e?.preventDefault();
    const p = new URLSearchParams({ tab: "history" });
    if (f.registrar !== "all") p.set("reg", f.registrar);
    if (f.group !== "all") p.set("type", f.group);
    p.set("from", f.from);
    p.set("to", f.to);
    if (f.q.trim()) p.set("q", f.q.trim());
    if (f.per !== 20) p.set("per", String(f.per));
    router.push(`/dashboard/rta-imports?${p.toString()}`);
  }

  return (
    <form onSubmit={apply} className="card-surface flex flex-wrap items-end gap-4 p-4">
      <Seg
        label="Registrar"
        value={f.registrar}
        onChange={(v) => set({ registrar: v })}
        items={[{ key: "all", label: "All" }, { key: "cams", label: "CAMS" }, { key: "kfintech", label: "KFintech" }]}
      />
      <Seg
        label="File type"
        value={f.group}
        onChange={(v) => set({ group: v })}
        items={[{ key: "all", label: "All" }, ...REPORT_GROUPS.map((g) => ({ key: g.key, label: g.label.replace(/ file$/, "") }))]}
      />
      <div className="w-40">
        <div className="text-sm font-medium mb-1">From</div>
        <DateField value={f.from} onChange={(e) => set({ from: e.target.value })} aria-label="From date" />
      </div>
      <div className="w-40">
        <div className="text-sm font-medium mb-1">To</div>
        <DateField value={f.to} onChange={(e) => set({ to: e.target.value })} aria-label="To date" />
      </div>
      <div className="min-w-48 flex-1">
        <label htmlFor="rta-history-q" className="block text-sm font-medium mb-1">Search</label>
        <input
          id="rta-history-q"
          value={f.q}
          onChange={(e) => set({ q: e.target.value })}
          placeholder="File, reference no., mailbox, ARN"
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
        />
      </div>
      <button type="submit" className={buttonClass("primary")}>
        <Search className="size-4" /> Search
      </button>
    </form>
  );
}
