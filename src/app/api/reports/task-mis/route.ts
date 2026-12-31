/** GET /api/reports/task-mis?period=&from=&to=&rm=&branch=&cat= — the Task MIS as Excel, a sheet per table (flag taskMis). */
import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { parseReportFilters } from "@/lib/reports/access";
import { periodInstants } from "@/components/reports/period-pages/period";
import { canViewAllTasks } from "@/lib/tasks/scope";
import { loadTaskMis, loadTaskMisMonths } from "@/lib/reports/task-mis";
import { TASK_MIS_FLAG, misColumns, misLines, misTables, monthName, monthRows, parseCategory } from "@/lib/reports/task-mis-core";
import { TASK_CATEGORY_NAME } from "@/lib/tasks/category-sql";
import { indiaDay } from "@/lib/tasks/daily-report/core";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    if ((await loadTenantLicense(session.tenantId)).featureFlags?.[TASK_MIS_FLAG] !== true) {
      return NextResponse.json({ error: "not available" }, { status: 404 });
    }
    const sp = Object.fromEntries(new URL(req.url).searchParams);
    const filters = parseReportFilters(sp, "month");
    const category = parseCategory(sp.cat);
    const all = canViewAllTasks(session);
    const f = { ...periodInstants(filters.period), category, rmId: all ? filters.rmId : null, branchId: all ? filters.branchId : null };
    const { rows, months } = await withTenant(session.tenantId, async (tx) => ({
      rows: await loadTaskMis(tx, session, f), months: await loadTaskMisMonths(tx, session, f),
    }));
    const wb = XLSX.utils.book_new();
    const add = (name: string, aoa: unknown[][]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name);
    const cols = (label: string) => misColumns(label).map((c) => (c.format === "pct" ? `${c.label} (%)` : c.format === "inr" ? `${c.label} (₹)` : c.label));
    const cells = (l: Record<string, unknown>) => misColumns("").map((c) => l[c.key] ?? "");
    const total = misLines(rows, "total")[0];
    add("Summary", [
      ["Task MIS"], ["Period", filters.period.label], ["Type of task", category ? TASK_CATEGORY_NAME[category] : "All"], [],
      ...(total ? misColumns("").slice(1).map((c, i) => [cols("")[i + 1], (total as Record<string, unknown>)[c.key] ?? ""]) : []),
    ]);
    const SHEET = { type: "By type", request: "By request", person: "By team member", branch: "By branch", platform: "By platform" };
    for (const t of misTables(rows)) add(SHEET[t.key], [cols(t.label), ...t.lines.map((l) => cells(l as unknown as Record<string, unknown>))]);
    add("Month on month", [
      ["Month", "Received", "Completed", "Amount completed (₹)"],
      ...monthRows(months, indiaDay().slice(0, 7)).map((m) => [monthName(m.month), m.received, m.completed, m.amount]),
    ]);
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    return new Response(new Uint8Array(buf), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="task-mis.xlsx"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
