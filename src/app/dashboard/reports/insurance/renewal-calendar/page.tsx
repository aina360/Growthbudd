import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { formatINR } from "@/lib/utils";
import { indiaToday } from "@/lib/dashboards/system/period";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { buttonClass } from "@/components/ui/button-class";
import { readInsQuery, runInsuranceReport, seesInsuranceReports } from "@/lib/reports/insurance/engine";
import { monthName } from "@/lib/reports/insurance/specs";
import { calendarWeeks, monthOf, shiftMonth } from "@/lib/reports/insurance/period";

export const dynamic = "force-dynamic";

const HERE = "/dashboard/reports/insurance/renewal-calendar";
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Renewals falling due on each day of a month. A day opens its policies in the Renewals report. */
export default async function RenewalCalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireSession();
  if (!seesInsuranceReports(session)) notFound();
  const today = indiaToday();
  const month = monthOf((await searchParams).month, today);
  const weeks = calendarWeeks(month);
  const from = `${month}-01`, to = weeks.flat().filter((d) => d.startsWith(month)).at(-1)!;
  const q = readInsQuery("renewals", { by: "day", period: "custom", from, to })!;
  const { groups, totals } = await withTenant(session.tenantId, (tx) => runInsuranceReport(tx, session, q));
  const byDay = new Map(groups.map((g) => [g.value, g]));
  const dayHref = (d: string) => `/dashboard/reports/insurance/renewals?by=day&period=custom&from=${from}&to=${to}&is=${d}`;

  return (
    <div className="space-y-5 max-w-7xl">
      <Link href="/dashboard/reports/insurance" className="flex items-center gap-1 text-sm text-muted-foreground hover:underline print:hidden">
        <ChevronLeft className="size-4" /> Insurance Reports
      </Link>
      <PageHeaderCard
        title="Renewal calendar"
        actions={
          <div className="flex items-center gap-2">
            <Link href={`${HERE}?month=${shiftMonth(month, -1)}`} className={buttonClass({ variant: "secondary", size: "sm" })} aria-label="Previous month"><ChevronLeft className="size-4" /></Link>
            <span className="min-w-24 text-center text-sm font-medium">{monthName(month)}</span>
            <Link href={`${HERE}?month=${shiftMonth(month, 1)}`} className={buttonClass({ variant: "secondary", size: "sm" })} aria-label="Next month"><ChevronRight className="size-4" /></Link>
          </div>
        }
      />
      <p className="text-sm text-muted-foreground">
        {Number(totals.due ?? 0).toLocaleString("en-IN")} due · {formatINR(Number(totals.premium_due ?? 0))} · {Number(totals.renewed ?? 0).toLocaleString("en-IN")} renewed · {Number(totals.pending ?? 0).toLocaleString("en-IN")} pending
      </p>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <div className="grid min-w-[700px] grid-cols-7 text-sm">
          {WEEKDAYS.map((d) => <div key={d} className="border-b px-2 py-2 text-xs font-medium text-muted-foreground">{d}</div>)}
          {weeks.flat().map((d) => {
            const g = byDay.get(d);
            const inside = d.startsWith(month);
            const box = `min-h-24 border-b border-r p-2 ${inside ? "" : "bg-muted/40"} ${d === today ? "ring-1 ring-inset ring-primary" : ""}`;
            const number = <div className={`text-xs ${inside ? "text-foreground" : "text-muted-foreground"}`}>{Number(d.slice(8))}</div>;
            if (!g || !inside) return <div key={d} className={box}>{number}</div>;
            return (
              <Link key={d} href={dayHref(d)} className={`${box} hover:bg-muted`}>
                {number}
                <div className="mt-1 font-semibold">{Number(g.due)} due</div>
                <div className="text-xs text-muted-foreground tabular-nums">{formatINR(Number(g.premium_due))}</div>
                {Number(g.pending) > 0 && <div className="text-xs text-warning">{Number(g.pending)} pending</div>}
              </Link>
            );
          })}
        </div>
      </div>
    </div>
  );
}
