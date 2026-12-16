/**
 * POST /api/integrations/nse-mf/schemes — download NSE's scheme master for the
 * firm now (it also refreshes every morning). Owner, or anyone who places NSE
 * orders.
 */
import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { syncSchemes } from "@/lib/nse/service";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST() {
  const session = await requireSession();
  if (!session.roles.includes("owner") && !can(session.roles, "nse.transact", session.permissions)) {
    return NextResponse.json({ error: "You cannot refresh NSE's scheme list." }, { status: 403 });
  }
  const r = await syncSchemes(session.tenantId);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
  return NextResponse.json({ ok: true, count: r.count });
}
