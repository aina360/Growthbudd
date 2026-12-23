/**
 * GET /api/client/reports/tax?fy=2025 — capital gains and dividends for a
 * financial year, with the unrealised position (the CRM's tax package PDF).
 */
import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { enforce } from "@/lib/rate-limit";
import { fifoRealizedGains } from "@/lib/tax/realized-gains";
import { loadFirmTxGroups, loadPrices, loadDividendDetail, notionalLotsFor, parseFy, fyLabel, type TxGroup } from "@/lib/tax/firm-gains";
import { renderTaxPackagePdf } from "@/lib/tax/tax-package-pdf";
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
  const fy = parseFy(req.nextUrl.searchParams.get("fy") ?? undefined);
  const id = s.viewing.id;
  const built = await withTenant(s.tenantId, async (tx) => {
    const inv = (await tx.execute(sql`SELECT id, name, pan FROM investors WHERE id = ${id}::uuid`)).rows[0] as { id: string; name: string; pan: string | null } | undefined;
    if (!inv) return null;
    const groups = await loadFirmTxGroups(tx, { tenantId: s.tenantId, investorId: id });
    const amfi = await loadPrices(tx, groups, s.tenantId);
    const dividends = await loadDividendDetail(tx, { tenantId: s.tenantId, investorId: id, fy });
    const group: TxGroup = groups.get(id) ?? { investorId: id, name: inv.name, pan: inv.pan, rmId: null, rows: [], cats: new Map() };
    const { lots } = notionalLotsFor(group, amfi, fy);
    const brand = await loadPdfBrand(tx, s.tenantId);
    const pdf = await renderTaxPackagePdf({
      investor: { name: inv.name ?? "Client", pan: inv.pan ?? null },
      brand,
      fy,
      realised: fifoRealizedGains(group.rows, fy),
      dividends,
      notional: { lots, asOf: new Date().toISOString().slice(0, 10) },
      generatedAt: new Date().toISOString(),
    });
    await auditDownload(tx, s.tenantId, s.investorId, id, "capital_gains", { fy });
    return { pdf, name: inv.name };
  });
  if (!built) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return pdfResponse(built.pdf, `${built.name}_capital_gains_${fyLabel(fy).replace(/\s+/g, "_")}.pdf`, req.nextUrl.searchParams.get("download") === "1");
}
