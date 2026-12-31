"use client";

/**
 * The filters of an insurance report: Group by, Period, Personal / Commercial,
 * team member and branch, kept in the address. A figure opened to its records
 * keeps the filters and closes when one changes.
 */

import { useEffect, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DateRangeField } from "@/components/ui/DateRangeField";
import { SelectField } from "@/components/ui/SelectField";

type Option = { value: string; label: string };
type Pick = { name: string; label: string; value: string; options: Option[]; blank?: string };
type Go = (patch: Record<string, string | null>) => void;

export function InsuranceReportFilters({ picks, period, periods, narrowed }: {
  /** The first is shown before Period. */
  picks: Pick[];
  period: { key: string; from: string; to: string; label: string };
  periods: Option[];
  narrowed: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const [custom, setCustom] = useState(false);
  const [range, setRange] = useState({ from: period.from, to: period.to });
  // Back / Forward changes the address under us.
  useEffect(() => {
    setCustom(false);
    setRange({ from: period.from, to: period.to });
  }, [period.key, period.from, period.to]);

  const go: Go = (patch) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries({ is: null, only: null, records: null, ...patch })) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const qs = next.toString();
    start(() => router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };

  return (
    <div className={`card-surface p-3 flex flex-wrap items-end gap-3 print:hidden ${pending ? "opacity-70" : ""}`}>
      {picks.slice(0, 1).map((p) => <PickField key={p.name} pick={p} go={go} />)}
      <label className="space-y-1">
        <span className="block text-xs text-muted-foreground">Period</span>
        <SelectField value={custom ? "custom" : period.key} className="min-w-40"
          onChange={(e) => (e.target.value === "custom" ? setCustom(true) : go({ period: e.target.value, from: null, to: null }))}>
          {periods.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </SelectField>
      </label>
      {picks.slice(1).map((p) => <PickField key={p.name} pick={p} go={go} />)}
      {narrowed && (
        <Button variant="ghost" size="sm" icon={<X className="size-3.5" />} onClick={() => go({ period: null, from: null, to: null, rm: null, branch: null, line: null, compare: null })}>
          Clear filters
        </Button>
      )}
      <div className="ml-auto self-center text-xs text-muted-foreground">
        {pending ? <span className="inline-flex items-center gap-1.5"><Loader2 className="size-3.5 animate-spin" /> Updating…</span> : period.label}
      </div>
      {custom && (
        <div className="basis-full flex flex-wrap items-end gap-3">
          <div className="max-w-md">
            <DateRangeField from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
          </div>
          <Button variant="primary" size="sm" disabled={!range.from || !range.to} loading={pending} onClick={() => go({ period: "custom", from: range.from, to: range.to })}>
            Apply
          </Button>
        </div>
      )}
    </div>
  );
}

function PickField({ pick, go }: { pick: Pick; go: Go }) {
  return (
    <label className="space-y-1">
      <span className="block text-xs text-muted-foreground">{pick.label}</span>
      <SelectField value={pick.value} onChange={(e) => go({ [pick.name]: e.target.value || null })} className="min-w-40">
        {pick.blank && <option value="">{pick.blank}</option>}
        {pick.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </SelectField>
    </label>
  );
}
