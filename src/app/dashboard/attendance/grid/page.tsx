import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { ChevronLeft, ChevronRight, Grid3x3, Download } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { ATTENDANCE_STATUS_SHORT, ATTENDANCE_STATUS_TONE, ATTENDANCE_STATUS_LABELS } from "@/lib/attendance/policy";
import { DownloadButton } from "@/components/common/SecureLinkButtons";
import { formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export default async function AttendanceGridPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireSession();
  const sp = await searchParams;
  const now = new Date();
  const current = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : current;
  const [y, m] = month.split("-").map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const monthStart = `${month}-01`;
  const monthEnd = `${shiftMonth(month, 1)}-01`;
  const label = formatDate(new Date(y, m - 1, 1), "monthYear");

  const { employees, cells } = await withTenant(session.tenantId, async (tx) => {
    const emp = await tx.execute(sql`
      SELECT id, name FROM users WHERE tenant_id = ${session.tenantId}::uuid AND status = 'active' ORDER BY name
    `);
    const att = await tx.execute(sql`
      SELECT employee_user_id, EXTRACT(DAY FROM attendance_date)::int AS day, status
      FROM attendance
      WHERE tenant_id = ${session.tenantId}::uuid
        AND attendance_date >= ${monthStart}::date AND attendance_date < ${monthEnd}::date
    `);
    return { employees: emp.rows as any[], cells: att.rows as any[] };
  });

  // grid[employeeId][day] = status
  const grid: Record<string, Record<number, string>> = {};
  for (const c of cells) {
    (grid[c.employee_user_id] ??= {})[Number(c.day)] = c.status;
  }
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);
  const todayDay = month === current ? now.getDate() : -1;
  const isManager = session.roles.some((r) => ["owner", "branch_head"].includes(r));

  function totals(eid: string) {
    const row = grid[eid] ?? {};
    let p = 0, l = 0, a = 0;
    for (const d of Object.values(row)) {
      if (d === "present" || d === "half_day") p++;
      else if (d === "on_leave") l++;
      else if (d === "absent") a++;
    }
    return { p, l, a };
  }

  return (
    <div className="space-y-5 max-w-[1400px]">
      <PageHeaderCard title={<><Grid3x3 className="size-6 text-muted-foreground" /> Monthly attendance</>} actions={<><div className="flex items-center gap-3 flex-wrap">
          <Link href={`/dashboard/attendance/grid?month=${shiftMonth(month, -1)}`} className="btn-ghost text-sm inline-flex items-center gap-1"><ChevronLeft className="size-4" /> {shiftMonth(month, -1)}</Link>
          <span className="font-bold tabular-nums">{label}</span>
          <Link href={`/dashboard/attendance/grid?month=${shiftMonth(month, 1)}`} className="btn-ghost text-sm inline-flex items-center gap-1">{shiftMonth(month, 1)} <ChevronRight className="size-4" /></Link>
          {isManager && (
            <DownloadButton url={`/api/attendance/export?month=${month}`} className="btn-ghost text-sm inline-flex items-center gap-1"><Download className="size-4" /> Export CSV</DownloadButton>
          )}
        </div></>} />

      {/* Legend */}
      <div className="flex flex-wrap gap-2 text-2xs">
        {Object.entries(ATTENDANCE_STATUS_LABELS).map(([k, l]) => (
          <span key={k} className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 ${ATTENDANCE_STATUS_TONE[k]}`}>
            <b>{ATTENDANCE_STATUS_SHORT[k]}</b> {l}
          </span>
        ))}
      </div>

      {employees.length === 0 ? (
        <div className="card-surface p-12 text-center text-sm text-muted-foreground">No active employees.</div>
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="text-xs border-collapse">
            <thead>
              <tr className="border-b">
                <th className="sticky left-0 bg-card text-left px-3 py-2 font-medium min-w-[140px] z-10">Employee</th>
                {days.map((d) => (
                  <th key={d} className={`px-1 py-2 font-medium text-center w-7 ${d === todayDay ? "bg-brand-cyan-light text-brand-cyan-deep" : "text-muted-foreground"}`}>{d}</th>
                ))}
                <th className="px-2 py-2 font-medium text-center">P</th>
                <th className="px-2 py-2 font-medium text-center">L</th>
                <th className="px-2 py-2 font-medium text-center">A</th>
              </tr>
            </thead>
            <tbody>
              {employees.map((e) => {
                const t = totals(e.id);
                return (
                  <tr key={e.id} className="border-b last:border-0 hover:bg-secondary/30">
                    <td className="sticky left-0 bg-card px-3 py-1.5 font-medium whitespace-nowrap z-10">{e.name}</td>
                    {days.map((d) => {
                      const st = grid[e.id]?.[d];
                      return (
                        <td key={d} className="px-0.5 py-1.5 text-center">
                          {st ? (
                            <span className={`inline-block w-6 rounded text-2xs font-bold ${ATTENDANCE_STATUS_TONE[st] ?? ""}`} title={ATTENDANCE_STATUS_LABELS[st]}>
                              {ATTENDANCE_STATUS_SHORT[st]}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">·</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="px-2 py-1.5 text-center font-bold text-emerald-700">{t.p}</td>
                    <td className="px-2 py-1.5 text-center font-bold text-blue-700">{t.l}</td>
                    <td className="px-2 py-1.5 text-center font-bold text-rose-700">{t.a}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
