"use client";

/**
 * The Birthday report's filters, kept in the URL: From month, To month and,
 * for whoever sees more than their own clients, RM and Branch.
 */

import { useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { SelectField } from "@/components/ui/SelectField";
import { MONTHS, type MonthRange } from "@/lib/reports/birthdays-core";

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
  range: MonthRange;
  thisMonth: number;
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

  // One month stays one month when "From" changes; a range keeps its end.
  const pickFrom = (m: number) => go({ month: String(m), upto: range.from === range.to ? null : String(range.to) });
  const narrowed = !!(rm || branch) || range.from !== thisMonth || range.to !== thisMonth;

  const months = MONTHS.map((name, i) => (
    <option key={name} value={i + 1}>
      {name}
    </option>
  ));

  return (
    <div className={`card-surface p-3 flex flex-wrap items-end gap-3 print:hidden ${pending ? "opacity-70" : ""}`}>
      <label className="space-y-1">
        <span className="block text-xs text-muted-foreground">From month</span>
        <SelectField value={range.from} onChange={(e) => pickFrom(Number(e.target.value))} className="min-w-36">
          {months}
        </SelectField>
      </label>
      <label className="space-y-1">
        <span className="block text-xs text-muted-foreground">To month</span>
        <SelectField
          value={range.to}
          onChange={(e) => go({ month: String(range.from), upto: e.target.value })}
          className="min-w-36"
        >
          {months}
        </SelectField>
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
          onClick={() => go({ month: null, upto: null, rm: null, branch: null })}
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
