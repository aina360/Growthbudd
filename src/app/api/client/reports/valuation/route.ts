/** GET /api/client/reports/valuation — the client's portfolio valuation statement (PDF). */
import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { valueInvestor } from "@/lib/finance/valuation";
import { renderValuationStatementPdf } from "@/lib/finance/valuation-pdf";
import { enforce } from "@/lib/rate-limit";
import { clientForApi } from "@/lib/client-portal/guard";
import { auditDownload, loadPdfBrand, pdfResponse } from "@/lib/client-portal/pdf";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const limited = enforce(req, "client.reports", { limit: 30, windowSec: 60 });
  if (limited) return limited;
  const g = await clientForApi();
  if ("res" in g) return g.res;
  const { s } = g;
  const built = await withTenant(s.tenantId, async (tx) => {
    const inv = (await tx.execute(sql`SELECT name, pan FROM investors WHERE id = ${s.viewing.id}::uuid`)).rows[0] as { name: string; pan: string | null } | undefined;
    if (!inv) return null;
    const pdf = await renderValuationStatementPdf({
      valuation: await valueInvestor(tx, s.viewing.id),
      investor: { name: inv.name, pan: inv.pan },
      brand: await loadPdfBrand(tx, s.tenantId),
      generatedAt: new Date().toISOString(),
    });
    await auditDownload(tx, s.tenantId, s.investorId, s.viewing.id, "valuation");
    return { pdf, name: inv.name };
  });
  if (!built) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return pdfResponse(built.pdf, `${built.name}_portfolio_valuation.pdf`, req.nextUrl.searchParams.get("download") === "1");
}
