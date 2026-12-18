/**
 * Category changes — how many clients moved from which category to which.
 *
 * Read from client_history (migration 0370), which records every change to
 * investors.client_category on any path — a person's edit, a bulk change, an
 * import or the automatic grading (lib/investors/category-rules.ts). A row
 * with no person is shown as Automatic. Access follows the client.
 */

import Link from "next/link";
import { sql } from "drizzle-orm";
import { ArrowDown, ArrowRight, ArrowUp, Sparkles } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { investorScopeSql } from "@/lib/investors/access";
import { loadCategoryRows } from "@/lib/investors/client-categories-server";
import { categoryKeys, categoryLabels } from "@/lib/investors/client-categories";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { EmptyState } from "@/components/common/EmptyState";
import { formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

const PERIODS = [
  { key: "month", label: "This month" },
  { key: "3m", label: "Last 3 months" },
  { key: "fy", label: "This FY" },
  { key: "all", label: "All time" },
] as const;
type PeriodKey = (typeof PERIODS)[number]["key"];

/** The period's first moment, India time, or null for all time. */
function since(p: PeriodKey): string | null {
  const now = new Date(Date.now() + 330 * 60_000); // India "today" read off a UTC date
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const day = (yy: number, mm: number) => `${yy}-${String(mm + 1).padStart(2, "0")}-01T00:00:00+05:30`;
  if (p === "month") return day(y, m);
  if (p === "3m") return day(m >= 2 ? y : y - 1, (m + 10) % 12);
  if (p === "fy") return day(m >= 3 ? y : y - 1, 3);
  return null;
}

const NONE = "";

export default async function CategoryChangesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const period: PeriodKey = PERIODS.some((p) => p.key === sp.p) ? (sp.p as PeriodKey) : "fy";
  const pick = sp.from !== undefined && sp.to !== undefined ? { from: sp.from === "none" ? NONE : sp.from.toUpperCase(), to: sp.to === "none" ? NONE : sp.to.toUpperCase() } : null;
  const start = since(period);

  const session = await requireSession();
  const data = await withTenant(session.tenantId, async (tx) => {
    const scope = await investorScopeSql(tx, session, "i");
    const rows = await loadCategoryRows(tx);
    const fromCol = sql`upper(btrim(coalesce(h.changes -> 'client_category' ->> 'from', '')))`;
    const toCol = sql`upper(btrim(coalesce(h.changes -> 'client_category' ->> 'to', '')))`;
    const where = sql`h.tenant_id = ${session.tenantId}::uuid
      AND h.changes -> 'client_category' IS NOT NULL
      AND ${fromCol} <> ${toCol}
      ${start ? sql`AND h.at >= ${start}::timestamptz` : sql``}
      AND ${scope}`;
    const pairs = await tx.execute(sql`
      SELECT ${fromCol} AS f, ${toCol} AS t, count(*)::int AS n, count(*) FILTER (WHERE h.actor_user_id IS NULL)::int AS auto
        FROM client_history h JOIN investors i ON i.id = h.client_id
       WHERE ${where}
       GROUP BY 1, 2`);
    const list = await tx.execute(sql`
      SELECT h.client_id, i.name, ${fromCol} AS f, ${toCol} AS t, h.at, u.name AS actor
        FROM client_history h
        JOIN investors i ON i.id = h.client_id
        LEFT JOIN users u ON u.id = h.actor_user_id
       WHERE ${where}
         ${pick ? sql`AND ${fromCol} = ${pick.from} AND ${toCol} = ${pick.to}` : sql``}
       ORDER BY h.at DESC
       LIMIT 300`);
    return {
      labels: categoryLabels(rows),
      order: categoryKeys(rows),
      pairs: pairs.rows as { f: string; t: string; n: number; auto: number }[],
      list: list.rows as { client_id: string; name: string; f: string; t: string; at: string; actor: string | null }[],
    };
  });

  // Higher in the firm's list = a better category; no category is below all.
  const rank = (c: string) => (c === NONE ? Number.MAX_SAFE_INTEGER : data.order.indexOf(c) < 0 ? data.order.length : data.order.indexOf(c));
  const name = (c: string) => (c === NONE ? "No category" : data.labels[c] ?? c);
  const pairs = [...data.pairs].sort((a, b) => b.n - a.n);
  const sum = (fn: (p: (typeof pairs)[number]) => boolean) => pairs.filter(fn).reduce((s, p) => s + Number(p.n), 0);
  const up = sum((p) => p.f !== NONE && p.t !== NONE && rank(p.t) < rank(p.f));
  const down = sum((p) => p.f !== NONE && p.t !== NONE && rank(p.t) > rank(p.f));
  const first = sum((p) => p.f === NONE);
  const total = sum(() => true);

  const href = (extra: Record<string, string>) => {
    const q = new URLSearchParams({ p: period, ...extra });
    return `/dashboard/investors/category-changes?${q}`;
  };
  const code = (c: string) => (c === NONE ? "none" : c);

  const tiles = [
    { label: "Moved up", value: up, icon: ArrowUp, tone: "text-success" },
    { label: "Moved down", value: down, icon: ArrowDown, tone: "text-destructive" },
    { label: "First category", value: first, icon: Sparkles, tone: "text-primary" },
    { label: "All changes", value: total, icon: ArrowRight, tone: "text-muted-foreground" },
  ];

  return (
    <div className="space-y-4">
      <PageHeaderCard
        title="Category changes"
        breadcrumb={[{ label: "Clients", href: "/dashboard/investors" }, { label: "Category changes" }]}
        actions={
          <div className="dash-seg" role="group">
            {PERIODS.map((p) => (
              <Link key={p.key} href={`/dashboard/investors/category-changes?p=${p.key}`} aria-current={p.key === period ? "true" : undefined}>
                {p.label}
              </Link>
            ))}
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className="card-surface p-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              {t.label}
              <t.icon className={`size-4 ${t.tone}`} />
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{t.value.toLocaleString("en-IN")}</div>
          </div>
        ))}
      </div>

      {pairs.length === 0 ? (
        <EmptyState title="No category changes in this period" description="Try a longer period." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-5">
          <div className="card-surface overflow-x-auto lg:col-span-2">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="px-4 py-2 text-left">From</th>
                  <th className="px-4 py-2 text-left">To</th>
                  <th className="px-4 py-2 text-right">Clients</th>
                  <th className="px-4 py-2 text-right">Automatic</th>
                </tr>
              </thead>
              <tbody>
                {pairs.map((p) => {
                  const on = pick && pick.from === p.f && pick.to === p.t;
                  const dir = p.f === NONE ? "" : rank(p.t) < rank(p.f) ? "text-success" : rank(p.t) > rank(p.f) ? "text-destructive" : "";
                  return (
                    <tr key={`${p.f}>${p.t}`} className={on ? "bg-secondary" : ""}>
                      <td className="px-4 py-2">
                        <Link href={on ? href({}) : href({ from: code(p.f), to: code(p.t) })} className="hover:underline">
                          {name(p.f)}
                        </Link>
                      </td>
                      <td className={`px-4 py-2 ${dir}`}>
                        <Link href={on ? href({}) : href({ from: code(p.f), to: code(p.t) })} className="hover:underline">
                          {name(p.t)}
                        </Link>
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums font-medium">{Number(p.n).toLocaleString("en-IN")}</td>
                      <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">{Number(p.auto).toLocaleString("en-IN")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="card-surface overflow-x-auto lg:col-span-3">
            <div className="flex items-center justify-between border-b px-4 py-2.5 text-sm font-medium">
              {pick ? `${name(pick.from)} → ${name(pick.to)}` : "Latest changes"}
              {pick && (
                <Link href={href({})} className="text-xs font-normal text-primary hover:underline">
                  Show all
                </Link>
              )}
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="px-4 py-2 text-left">Client</th>
                  <th className="px-4 py-2 text-left">Change</th>
                  <th className="px-4 py-2 text-left">When</th>
                  <th className="px-4 py-2 text-left">By</th>
                </tr>
              </thead>
              <tbody>
                {data.list.map((r, i) => (
                  <tr key={`${r.client_id}-${i}`}>
                    <td className="px-4 py-2">
                      <Link href={`/dashboard/investors/${r.client_id}`} className="font-medium hover:underline">
                        {r.name}
                      </Link>
                    </td>
                    <td className="px-4 py-2 whitespace-nowrap">
                      {name(r.f)} → {name(r.t)}
                    </td>
                    <td className="px-4 py-2 whitespace-nowrap text-muted-foreground">{formatDate(r.at)}</td>
                    <td className="px-4 py-2 text-muted-foreground">{r.actor ?? "Automatic"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
