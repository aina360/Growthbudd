/** One firm's attendance for one day, as a PDF — what the download and the morning email both send. */

import { withTenant } from "@/db/client";
import { loadAttendanceReport } from "./load";
import { renderAttendanceReportPdf } from "./render";

export async function buildAttendanceReportPdf(tenantId: string, date: string, now: Date = new Date()) {
  const data = await withTenant(tenantId, (tx) => loadAttendanceReport(tx, tenantId, date, now));
  // Drawn after the transaction: the logo is fetched over the network.
  return { pdf: await renderAttendanceReportPdf(data, now), report: data.report };
}
