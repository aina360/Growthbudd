/** "By team member": a button per person with their count; a click lists theirs. Used by Tasks, Leads and Opportunities. */

import Link from "next/link";
import { Users } from "lucide-react";
import { Card } from "@/components/ui/Card";
import type { TeamChip } from "@/lib/team-strip";
import { cn } from "@/lib/utils";

export function TeamStrip({
  label,
  chips,
  selected,
  hrefFor,
}: {
  /** What the card is, for a screen reader: "Tasks by team member". */
  label: string;
  chips: TeamChip[];
  /** The ids the list is narrowed to. */
  selected: string[];
  /** Where a person's button goes; `null` is "Show everyone". */
  hrefFor: (id: string | null) => string;
}) {
  if (!chips.length) return null;
  return (
    <Card className="p-3 sm:p-4">
      <section aria-label={label} className="space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
            <Users className="size-4" aria-hidden /> By team member
          </h2>
          {selected.length > 0 && (
            <Link href={hrefFor(null)} scroll={false} className="inline-flex min-h-6 items-center text-sm font-medium text-primary hover:underline">
              Show everyone
            </Link>
          )}
        </div>
        <ul className="flex flex-wrap gap-2">
          {chips.map((c) => {
            const on = selected.includes(c.id);
            return (
              <li key={c.id}>
                <Link
                  href={hrefFor(c.id)}
                  scroll={false}
                  aria-current={on ? "true" : undefined}
                  className={cn(
                    "inline-flex min-h-8 items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition-colors",
                    on ? "border-primary bg-primary/10 text-foreground" : "border-border hover:bg-secondary/60",
                    !on && c.count === 0 && "text-muted-foreground",
                  )}
                >
                  <span>{c.name}{c.former ? " (inactive)" : ""}</span>
                  <span className={cn("tabular-nums", c.count > 0 && "font-semibold")}>{c.count.toLocaleString("en-IN")}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </Card>
  );
}
