/** GET /api/client/reports/goal/[id] — one goal's report (PDF). */
import { NextRequest, NextResponse } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { goals } from "@/db/schema";
import { enforce } from "@/lib/rate-limit";
import { renderGoalPdf } from "@/lib/goal-planning/goal-pdf";
import { clientForApi } from "@/lib/client-portal/guard";
import { auditDownload, loadPdfBrand, pdfResponse } from "@/lib/client-portal/pdf";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const limited = enforce(req, "client.reports", { limit: 30, windowSec: 60 });
  if (limited) return limited;
  const g = await clientForApi();
  if ("res" in g) return g.res;
  const { s } = g;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const built = await withTenant(s.tenantId, async (tx) => {
    const [goal] = await tx.select().from(goals)
      .where(and(eq(goals.id, id), eq(goals.investorId, s.viewing.id), ne(goals.status, "abandoned"))).limit(1);
    if (!goal) return null;
    const pdf = await renderGoalPdf({ goal, refId: goal.id, investor: { name: s.viewing.name }, brand: await loadPdfBrand(tx, s.tenantId) });
    await auditDownload(tx, s.tenantId, s.investorId, s.viewing.id, "goal", { goalId: id });
    return { pdf, name: goal.name };
  });
  if (!built) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return pdfResponse(built.pdf, `Goal_${built.name}.pdf`, req.nextUrl.searchParams.get("download") === "1");
}
