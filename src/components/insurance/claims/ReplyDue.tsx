/** Whose turn it is on a claim and by when, for the claims list. */

import { dmy, dueTone, gap, type ClockKind } from "@/lib/insurance/claim-process/core";

const WHO: Record<string, string> = { us: "Us", insurer: "Insurer", client: "Client" };

export function ReplyDue({ clock, closed }: { clock: { waiting: string; kind: string; due: string | null } | null; closed: boolean }) {
  if (!clock?.waiting || closed) return <span className="text-muted-foreground">—</span>;
  const tone = clock.due ? dueTone(clock.due, clock.kind as ClockKind) : "ok";
  return (
    <span className="whitespace-nowrap">
      {WHO[clock.waiting] ?? ""}
      {clock.due && <span className={`block tabular-nums ${tone === "late" ? "font-medium text-destructive" : tone === "soon" ? "font-medium" : "text-muted-foreground"}`} title={`Due ${dmy(clock.due)}`}>{gap(clock.due)}</span>}
    </span>
  );
}
