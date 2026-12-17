/** Small pieces the client pages share. Server-safe (no hooks). */
import type { ReactNode } from "react";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

export function Tile({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "up" | "down" }) {
  return (
    <div className="card-surface p-4 min-w-0">
      <div className="text-2xs text-muted-foreground">{label}</div>
      <div className={cn("mt-1 text-xl font-semibold tabular-nums", tone === "up" && "text-success", tone === "down" && "text-destructive")}>{value}</div>
      {sub ? <div className="mt-1 text-2xs text-muted-foreground">{sub}</div> : null}
    </div>
  );
}

export function TileRow({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{children}</div>;
}

export const money = (n: number | null | undefined) => (n == null ? "—" : formatMoney(n));
export const pct = (fraction: number | null | undefined, digits = 1) =>
  fraction == null || !Number.isFinite(fraction) ? "—" : `${fraction >= 0 ? "+" : ""}${(fraction * 100).toFixed(digits)}%`;

export function ProgressBar({ value, tone = "primary" }: { value: number; tone?: "primary" | "success" | "warning" }) {
  const w = Math.max(0, Math.min(100, value));
  return (
    <div className="h-2 rounded-full bg-secondary overflow-hidden" role="progressbar" aria-valuenow={Math.round(w)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cn("h-full rounded-full", tone === "success" ? "bg-success" : tone === "warning" ? "bg-warning" : "bg-primary")} style={{ width: `${w}%` }} />
    </div>
  );
}

export function PageTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h1 className="text-xl font-semibold">{children}</h1>
      {action}
    </div>
  );
}

export const GOAL_STATUS: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" | "info" }> = {
  achieved: { label: "Achieved", tone: "success" },
  on_track: { label: "On track", tone: "success" },
  behind_track: { label: "Behind", tone: "warning" },
  not_started: { label: "Not started", tone: "neutral" },
  active: { label: "Active", tone: "info" },
  on_hold: { label: "On hold", tone: "neutral" },
};
