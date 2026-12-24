import { handleApiError } from "@/lib/api/error-handler";
/** GET /api/quick-view/{lead|investor}/{id} — the side panel on the Leads and Clients lists (lib/quick-view). */
import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { isFieldAllowed } from "@/lib/auth/field-gate";
import { loadTenantLicense } from "@/lib/auth/license";
import { loadViewableInvestor, requireInvestorView } from "@/lib/investors/access";
import { loadViewableLead } from "@/lib/leads/access";
import { loadQuickViewWork, type QuickView } from "@/lib/quick-view/load";
import { readTags } from "@/lib/tags/core";
import { editableRowsSql } from "@/lib/tags/server";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: NextRequest, { params }: { params: Promise<{ type: string; id: string }> }) {
  try {
    const { type, id } = await params;
    const session = await requireSession();
    if ((type !== "lead" && type !== "investor") || !UUID.test(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (type === "investor") requireInvestorView(session);
    const license = await loadTenantLicense(session.tenantId, session.roles);
    const shown = (f: string) => type === "lead" || isFieldAllowed(license, "investor", f);

    const view = await withTenant(session.tenantId, async (tx): Promise<QuickView | null> => {
      const row = type === "lead" ? await loadViewableLead(tx, session, id) : await loadViewableInvestor(tx, session, id);
      if (!row) return null;
      const table = sql.raw(type === "lead" ? "leads" : "investors");
      const mine = await tx.execute(sql`SELECT 1 FROM ${table} WHERE id = ${id}::uuid AND tenant_id = ${session.tenantId}::uuid AND ${await editableRowsSql(tx, session, type)}`);
      return {
        phone: shown("phone") ? row.phone ?? null : null,
        email: shown("email") ? row.email ?? null : null,
        lastContactAt: row.lastContactAt ? new Date(row.lastContactAt).toISOString() : null,
        tags: readTags(row.tags),
        canTag: mine.rows.length > 0,
        canAddTask: can(session.roles, "task.edit.all", session.permissions) || can(session.roles, "task.edit.assigned", session.permissions),
        ...(await loadQuickViewWork(tx, session.tenantId, { type, id })),
      };
    });
    return view ? NextResponse.json(view) : NextResponse.json({ error: "not found" }, { status: 404 });
  } catch (err) {
    return handleApiError(err);
  }
}
