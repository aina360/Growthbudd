"use client";

/**
 * The Birthday report's filters, kept in the URL: From date, To date (the same
 * calendar field as a task's dates) and, for whoever sees more than their own
 * clients, RM and Branch.
 */

import { useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DateField } from "@/components/ui/DateField";
import { SelectField } from "@/components/ui/SelectField";
import { monthRange, type BirthdayRange } from "@/lib/reports/birthdays-core";

type Option = { value: string; label: string };

export function BirthdayFilterBar({
  range,
  thisMonth,
  offerPeople,
  rm,
  branch,
  people,
  branches,
}: {
  range: BirthdayRange;
  thisMonth: BirthdayRange;
  offerPeople: boolean;
  rm: string | null;
  branch: string | null;
  people: Option[];
  branches: Option[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();

  function go(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const qs = next.toString();
    start(() => router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  }

  // Picking one end past the other moves the other to that month's edge.
  const pickFrom = (day: string) => go({ from: day || null, to: day && day > range.to ? monthRange(day).to : range.to });
  const pickTo = (day: string) => go({ from: day && day < range.from ? monthRange(day).from : range.from, to: day || null });
  const narrowed = !!(rm || branch) || range.from !== thisMonth.from || range.to !== thisMonth.to;

  return (
    <div className={`card-surface p-3 flex flex-wrap items-end gap-3 print:hidden ${pending ? "opacity-70" : ""}`}>
      <label className="space-y-1">
        <span className="block text-xs text-muted-foreground">From date</span>
        <DateField value={range.from} onChange={(e) => pickFrom(e.target.value)} className="w-44" aria-label="From date" />
      </label>
      <label className="space-y-1">
        <span className="block text-xs text-muted-foreground">To date</span>
        <DateField value={range.to} onChange={(e) => pickTo(e.target.value)} className="w-44" aria-label="To date" />
      </label>
      {offerPeople && (
        <label className="space-y-1">
          <span className="block text-xs text-muted-foreground">RM / team member</span>
          <SelectField value={rm ?? ""} onChange={(e) => go({ rm: e.target.value || null })} className="min-w-44">
            <option value="">Everyone</option>
            {people.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </SelectField>
        </label>
      )}
      {offerPeople && branches.length > 1 && (
        <label className="space-y-1">
          <span className="block text-xs text-muted-foreground">Branch</span>
          <SelectField value={branch ?? ""} onChange={(e) => go({ branch: e.target.value || null })} className="min-w-40">
            <option value="">All branches</option>
            {branches.map((b) => (
              <option key={b.value} value={b.value}>
                {b.label}
              </option>
            ))}
          </SelectField>
        </label>
      )}
      {narrowed && (
        <Button
          variant="ghost"
          size="sm"
          icon={<X className="size-3.5" />}
          onClick={() => go({ from: null, to: null, rm: null, branch: null })}
        >
          This month
        </Button>
      )}
      {pending && (
        <span className="ml-auto inline-flex items-center gap-1.5 self-center text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Updating…
        </span>
      )}
    </div>
  );
}
