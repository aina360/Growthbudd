/** The chart view of a list (lib/list-charts): one bar a group, its name and figure in words, each opening its rows. */
import Link from "next/link";
import { InlineEmpty } from "@/components/common/EmptyState";
import { formatPercent } from "@/lib/format";
import { CHART } from "@/lib/dashboard/chart-palette";
import type { ListChartData } from "@/lib/list-charts/server";

export function ListChart({ data, sp, noun }: { data: ListChartData; sp: Record<string, string | undefined>; noun: string }) {
  const to = (set: Record<string, string>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...set })) if (v && k !== "page") q.set(k, v);
    return `${data.path}?${q.toString()}`;
  };
  const seg = (label: string, items: { key: string; label: string }[], current: string, param: string) => (
    <div className="dash-seg" role="group" aria-label={label}>
      {items.map((f) => (
        <Link key={f.key} href={to({ [param]: f.key })} scroll={false} aria-current={f.key === current ? "true" : undefined}>{f.label}</Link>
      ))}
    </div>
  );
  return (
    <div className="card-surface p-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        {seg("Group by", data.fields, data.by, "by")}
        {seg("Show", data.measures, data.measure, "measure")}
      </div>
      {data.bars.length === 0 ? (
        <InlineEmpty message={`No ${noun}s match these filters.`} />
      ) : (
        <ul>
          {data.bars.map((b) => {
            const row = (
              <>
                <span className="w-28 shrink-0 truncate text-sm sm:w-44" title={b.label}>{b.label}</span>
                <span className="min-w-0 flex-1">
                  <span
                    className="block h-4 rounded-r"
                    style={{ width: `${b.width * 100}%`, minWidth: b.value > 0 ? 2 : 0, background: CHART.blue }}
                  />
                </span>
                <span className="w-28 shrink-0 text-right text-sm tabular-nums sm:w-36">
                  <span className={b.value > 0 ? "font-semibold" : "text-muted-foreground"}>{b.text}</span>
                  {b.value > 0 && <span className="ml-1.5 text-xs text-muted-foreground">{formatPercent(b.share * 100, 0)}</span>}
                </span>
              </>
            );
            const tip = `${b.label}: ${b.text}${data.measure === "count" ? "" : ` · ${b.count.toLocaleString("en-IN")} ${noun}${b.count === 1 ? "" : "s"}`}`;
            const cls = "flex items-center gap-3 rounded-lg px-2 py-1.5";
            return (
              <li key={b.label}>
                {b.href
                  ? <Link href={b.href} title={tip} className={`${cls} hover:bg-secondary`}>{row}</Link>
                  : <div title={tip} className={cls}>{row}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
