import Link from "next/link";
import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Clock, CircleDashed } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { buttonClass } from "@/components/ui/button-class";
import { healthBandClasses, type HealthBand } from "@/lib/investors/health";
import type { AttentionItem } from "@/lib/investors/needs-attention";
import { cn } from "@/lib/utils";

/** Rows shown before "Show more". */
const FIRST = 5;

/**
 * "Needs attention" (Design B): what is wrong or missing on this client, the
 * blockers first, each with the one button that fixes it. The health score
 * sits in the header as a chip; its deductions are the rows. Server component.
 */
export function ClientNeedsAttention({
  items,
  health,
  setup,
  verify,
  log,
}: {
  items: AttentionItem[];
  health: { score: number; band: HealthBand } | null;
  /** The guided client setup button. */
  setup: ReactNode;
  /** The Verify email / phone pills. */
  verify: ReactNode;
  /** Log call / visit. */
  log: ReactNode;
}) {
  const band = health ? healthBandClasses(health.band) : null;

  const row = (it: AttentionItem) => {
    const Icon = it.level === "block" ? AlertTriangle : it.level === "late" ? Clock : CircleDashed;
    const a = it.action;
    return (
      <li key={it.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
        <Icon
          aria-hidden
          className={cn(
            "size-4 shrink-0",
            it.level === "block" ? "text-destructive" : it.level === "late" ? "text-warning-foreground" : "text-muted-foreground",
          )}
        />
        <span className="min-w-0 flex-1 text-sm">{it.text}</span>
        {a && (
          <span className="ml-auto flex flex-wrap items-center gap-1.5">
            {a.kind === "link" ? (
              a.href.startsWith("#") ? (
                <a href={a.href} className={buttonClass("secondary", "sm")}>{a.label}</a>
              ) : (
                <Link href={a.href} className={buttonClass("secondary", "sm")}>{a.label}</Link>
              )
            ) : a.kind === "setup" ? setup : a.kind === "verify" ? verify : log}
          </span>
        )}
      </li>
    );
  };

  return (
    <Card className="px-5 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <AlertTriangle className="size-4 text-muted-foreground" aria-hidden />
          Needs attention
        </h2>
        {items.length > 0 && <span className="text-xs tabular-nums text-muted-foreground">{items.length}</span>}
        {health && band && (
          <span
            className={`ml-auto inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${band.chip}`}
            title="Client health: starts at 100 and loses points for each item listed here"
          >
            <span className={`size-2 rounded-full ${band.dot}`} aria-hidden />
            Health {health.score}
          </span>
        )}
      </div>
      {items.length === 0 ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <CheckCircle2 className="size-4 text-success" aria-hidden /> Nothing needs attention.
        </p>
      ) : (
        <>
          <ul className="mt-1 divide-y divide-border">{items.slice(0, FIRST).map(row)}</ul>
          {items.length > FIRST && (
            <details className="group">
              <summary className="cursor-pointer list-none pt-2 text-xs font-medium text-primary hover:underline group-open:hidden">
                Show {items.length - FIRST} more
              </summary>
              <ul className="divide-y divide-border border-t border-border">{items.slice(FIRST).map(row)}</ul>
            </details>
          )}
        </>
      )}
    </Card>
  );
}
