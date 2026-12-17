/**
 * Goal GPS colours and words. SVG ink is resolved hex (an SVG fill that names
 * a CSS variable paints black when the variable is missing — see
 * lib/dashboard/chart-palette.ts), so every colour the map and charts draw
 * comes from here. Plain module: server and client components both use it.
 */
import { CHART } from "@/lib/dashboard/chart-palette";
import type { GoalState } from "@/lib/client-portal/goal-gps";
import type { BadgeTone } from "@/components/ui/Badge";

export const GPS = {
  road: "#0F2A33",
  lane: "#FFFFFF",
  travelled: CHART.teal,
  today: CHART.sky,
  muted: "#94A3B8",
  grid: "#E5E7EB",
  label: "#475569",
} as const;

export const STATE: Record<GoalState, { label: string; ink: string; tone: BadgeTone }> = {
  reached: { label: "Reached", ink: CHART.purple, tone: "accent" },
  on_track: { label: "On track", ink: CHART.green, tone: "success" },
  behind: { label: "Needs more each month", ink: CHART.amber, tone: "warning" },
  not_started: { label: "Not started", ink: CHART.slate, tone: "neutral" },
};

/** Short form for a badge on a goal card. */
export function stateBadge(state: GoalState, shortPerMonth: number, money: (n: number) => string): string {
  if (state === "behind" && shortPerMonth > 0) return `${money(shortPerMonth)}/mo short`;
  if (state === "behind") return "Behind";
  return STATE[state].label;
}
