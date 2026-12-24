/**
 * What every table report of the client login does around its own table: the
 * limit, the signed-in client, the firm's letterhead, the audit row. The report
 * is built outside a transaction, so it may read NAVs over the network. Server only.
 */
import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { enforce } from "@/lib/rate-limit";
import { clientForApi } from "./guard";
import { auditDownload, loadPdfBrand, pdfResponse } from "./pdf";
import { renderTableReportPdf, type TableReport } from "./report-pdf";
import { firstOf } from "./rows";

export type ReportRead = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
type Built = { report: TableReport; meta?: Record<string, unknown> } | { error: string };

export async function serveTableReport(
  req: NextRequest, kind: string,
  build: (read: ReportRead, who: { tenantId: string; investorId: string }) => Promise<Built>,
): Promise<Response> {
  const limited = enforce(req, "client.reports", { limit: 30, windowSec: 60 });
  if (limited) return limited;
  const g = await clientForApi();
  if ("res" in g) return g.res;
  const { s } = g;
  const read: ReportRead = (fn) => withTenant(s.tenantId, fn);
  const head = await read(async (tx) => ({
    investor: firstOf<{ name: string; pan: string | null }>(await tx.execute(sql`SELECT name, pan FROM investors WHERE id = ${s.viewing.id}::uuid`)),
    brand: await loadPdfBrand(tx, s.tenantId),
  }));
  if (!head.investor) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const built = await build(read, { tenantId: s.tenantId, investorId: s.viewing.id });
  if ("error" in built) return NextResponse.json({ error: built.error }, { status: 400 });
  const { name, pan } = head.investor;
  const pdf = await renderTableReportPdf({ report: built.report, investor: { name, pan: pan?.startsWith("NOPAN") ? null : pan }, brand: head.brand, generatedAt: new Date() });
  await read((tx) => auditDownload(tx, s.tenantId, s.investorId, s.viewing.id, kind, built.meta));
  return pdfResponse(pdf, `${name}_${kind}.pdf`, req.nextUrl.searchParams.get("download") === "1");
}
