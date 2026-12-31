/**
 * POST /api/insurance/commissions/statement — an insurer's commission
 * statement (Excel / CSV) against the pending payins this person sees.
 *
 *   file, reference, columns (JSON, once the person has checked them)
 *   apply=1   mark what matched as received; left out, only show it
 *
 * The file is read each time and never kept.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { insuranceCommissions } from "@/db/schema";
import { handleApiError } from "@/lib/api/error-handler";
import { clientMetaFromHeaders, recordAudit } from "@/lib/audit";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { istToday } from "@/lib/dates/ist-input";
import { readSheetRows } from "@/lib/imports/sheet/read";
import { parseDay } from "@/lib/imports/sheet/values";
import { COMMISSION_FROM, commissionScopeSql, requireCommissionFlow } from "@/lib/insurance/commission/service";
import { guessColumns, matchStatement, parseAmount, type StatementColumns, type StatementLine } from "@/lib/insurance/commission/statement";

export const dynamic = "force-dynamic";
const MAX_BYTES = 10 * 1024 * 1024, MAX_ROWS = 5000;

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    requireCap(session.roles, "insurance.commission.view", session.permissions);
    await requireCommissionFlow(session);
    await assertActiveLicense(session.tenantId, session.roles);
    const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File) || !file.size) return bad("Choose the insurer's statement.");
    if (file.size > MAX_BYTES) return bad("The file is over 10 MB.");
    const sheet = readSheetRows(Buffer.from(await file.arrayBuffer()));
    if ("error" in sheet) return bad(sheet.error);
    if (sheet.rows.length > MAX_ROWS) return bad(`The statement has more than ${MAX_ROWS.toLocaleString("en-IN")} rows. Split it and load the parts.`);

    let columns: StatementColumns = guessColumns(sheet.headers);
    try {
      const chosen = JSON.parse(String(form?.get("columns") || "null")) as Partial<StatementColumns> | null;
      if (chosen) for (const k of Object.keys(columns) as Array<keyof StatementColumns>) {
        if (typeof chosen[k] === "string") columns = { ...columns, [k]: sheet.headers.includes(chosen[k]) ? chosen[k] : "" };
      }
    } catch { /* not JSON: the guessed columns stand */ }
    const today = istToday();
    const lines: StatementLine[] = !columns.policy || !columns.amount ? [] : sheet.rows.map((r) => {
      const on = columns.date ? parseDay(r.cells[columns.date] ?? "") : null;
      return {
        row: r.n, policyNumber: r.cells[columns.policy] ?? "", amount: parseAmount(r.cells[columns.amount]),
        date: on?.ok && on.value <= today ? on.value : null, reference: columns.reference ? (r.cells[columns.reference] ?? "").slice(0, 120) : "",
      };
    });
    const apply = form?.get("apply") === "1";
    if (apply && !lines.length) return bad("Choose the policy number and amount columns.");
    const statementRef = (String(form?.get("reference") ?? "").trim() || `Statement ${today}`).slice(0, 120);

    const result = await withTenant(session.tenantId, async (tx) => {
      const scope = await commissionScopeSql(tx, session);
      const pending = lines.length ? (await tx.execute(sql`
        SELECT c.id, c.policy_number, p.policy_number AS now_number, c.amount::float8 AS amount, i.name AS holder
          FROM ${COMMISSION_FROM}
         WHERE ${scope} AND c.kind = 'payin' AND c.status = 'pending'
         ORDER BY c.due_on NULLS LAST, c.created_at, c.id
      `)).rows as Array<{ id: string; policy_number: string | null; now_number: string | null; amount: number; holder: string | null }> : [];
      const r = matchStatement(lines, pending.map((p) => ({ id: p.id, policyNumbers: [p.policy_number, p.now_number], amount: Number(p.amount), holder: p.holder })));
      if (!apply) return r;
      const now = new Date();
      for (const m of r.matched) {
        const set = { status: "received" as const, receivedAmount: String(m.received), settledOn: m.line.date ?? today, statementRef, ...(m.line.reference ? { reference: m.line.reference } : {}) };
        const done = await tx.update(insuranceCommissions).set({ ...set, updatedAt: now })
          .where(and(eq(insuranceCommissions.id, m.id), eq(insuranceCommissions.tenantId, session.tenantId), eq(insuranceCommissions.status, "pending"))).returning({ id: insuranceCommissions.id });
        if (!done.length) continue;
        await recordAudit(tx, {
          tenantId: session.tenantId, actorUserId: session.userId, action: "insurance_commission.update",
          entityType: "insurance_commission", entityId: m.id, before: { status: "pending" }, after: { ...set, receivedAmount: m.received },
          ...clientMetaFromHeaders(req.headers),
        });
      }
      return r;
    });
    return NextResponse.json({ headers: sheet.headers, columns, rows: sheet.rows.length, statementRef, applied: apply, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
