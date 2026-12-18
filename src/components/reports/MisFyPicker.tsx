"use client";

/**
 * Fiscal-year selector for the Results MIS. Navigates to ?fy=YYYY-YY so the
 * server component re-queries — keeps all the heavy aggregation server-side.
 * The other params (the RM / Branch filters) are kept, so changing the year
 * never drops a filter. Print lives with the export buttons.
 */

import { useTransition } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { SelectField } from "@/components/ui/SelectField";

export function MisFyPicker({ fy, options }: { fy: string; options: string[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  function pick(value: string) {
    const next = new URLSearchParams(params.toString());
    next.set("fy", value);
    start(() => router.push(`${pathname}?${next.toString()}`, { scroll: false }));
  }
  return (
    <div className="card-surface p-3 flex flex-wrap items-end gap-3 print:hidden">
      <label className="space-y-1">
        <span className="block text-xs text-muted-foreground">Financial year</span>
        <SelectField className="w-40" value={fy} onChange={(e) => pick(e.target.value)}>
          {options.map((o) => (
            <option key={o} value={o}>
              FY {o}
            </option>
          ))}
        </SelectField>
      </label>
      {pending && (
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground self-center">
          <Loader2 className="size-3.5 animate-spin" /> Updating…
        </span>
      )}
    </div>
  );
}
