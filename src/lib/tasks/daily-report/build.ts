/** One firm's report for one day, as a PDF — what the download and the morning email both send. */

import { withTenant } from "@/db/client";
import { loadDailyReport } from "./load";
import { renderDailyReportPdf } from "./render";

export async function buildDailyReportPdf(tenantId: string, date: string, now: Date = new Date()) {
  const data = await withTenant(tenantId, (tx) => loadDailyReport(tx, tenantId, date));
  // Drawn after the transaction: the logo is fetched over the network.
  return { pdf: await renderDailyReportPdf(data, now), report: data.report, firmName: data.firm.name };
}
