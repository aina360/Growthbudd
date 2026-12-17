/**
 * Asset mix today vs after the proposal (lib/proposals/allocation.ts) — one
 * row per class, two thin bars. No hooks, so it renders on the server (the
 * proposal page, the client's link) and in the builder alike.
 */

import { ALLOC_LABEL, ALLOC_ORDER, sharePct, type AllocationView } from "@/lib/proposals/allocation";

const HUE: Record<string, string> = {
  equity: "bg-primary",
  hybrid: "bg-chart-2",
  debt: "bg-chart-3",
  gold: "bg-chart-4",
  other: "bg-muted-foreground/50",
};

export function AllocationBars({ view, beforeLabel = "Today", afterLabel = "After" }: { view: AllocationView; beforeLabel?: string; afterLabel?: string }) {
  const rows = ALLOC_ORDER.filter((k) => view.before[k] > 0 || view.after[k] > 0);
  return (
    <div className="space-y-2">
      <div className="flex gap-4 text-2xs text-muted-foreground">
        <span className="flex items-center gap-1"><span className="inline-block h-1.5 w-4 rounded-full bg-foreground/25" />{beforeLabel}</span>
        <span className="flex items-center gap-1"><span className="inline-block h-1.5 w-4 rounded-full bg-primary" />{afterLabel}</span>
      </div>
      {rows.map((k) => {
        const b = sharePct(view.before[k], view.beforeTotal);
        const a = sharePct(view.after[k], view.afterTotal);
        return (
          <div key={k} className="grid items-center gap-2 text-xs" style={{ gridTemplateColumns: "5rem minmax(0, 1fr) 6.5rem" }}>
            <span className="text-muted-foreground">{ALLOC_LABEL[k]}</span>
            <span className="space-y-0.5">
              <span className="block h-1.5 rounded-full bg-secondary overflow-hidden">
                <span className="block h-full rounded-full bg-foreground/25" style={{ width: `${b}%` }} />
              </span>
              <span className="block h-1.5 rounded-full bg-secondary overflow-hidden">
                <span className={`block h-full rounded-full ${HUE[k]}`} style={{ width: `${a}%` }} />
              </span>
            </span>
            <span className="tabular-nums text-right">
              {b}% <span className="text-muted-foreground">→</span> <b className={a !== b ? "" : "font-normal"}>{a}%</b>
            </span>
          </div>
        );
      })}
      <p className="text-2xs text-muted-foreground">
        After the one-time money, switches and redemptions and the first year of SIPs and STPs; market movement ignored.
      </p>
    </div>
  );
}
