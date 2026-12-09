import { handleApiError } from "@/lib/api/error-handler";
/**
 * GET /api/reports/systematic-recon?month=YYYY-MM&kinds=SIP,STP,SWP
 * The SIP / STP / SWP reconciliation as Excel, one sheet per kind, in the
 * layout of the team's COMPARE sheets (flag systematicRecon).
 */
import { NextRequest } from "next/server";
import * as XLSX from "xlsx";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { monthBounds } from "@/lib/reports/systematic-sheet";
import { SYSTEMATIC_RECON_FLAG, loadSystematicRecon, reconAoa } from "@/lib/reports/systematic-recon";
import { RECON_KINDS } from "@/lib/reports/systematic-recon-core";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    if ((await loadTenantLicense(session.tenantId)).featureFlags?.[SYSTEMATIC_RECON_FLAG] !== true) {
      return new Response(JSON.stringify({ error: "not available" }), { status: 404 });
    }
    const url = new URL(req.url);
    const month = url.searchParams.get("month") ?? "";
    if (!monthBounds(month)) return new Response(JSON.stringify({ error: "month must be YYYY-MM" }), { status: 400 });
    const asked = (url.searchParams.get("kinds") ?? "SIP,STP,SWP").split(",").map((k) => k.trim().toUpperCase());
    const kinds = RECON_KINDS.filter((k) => asked.includes(k));
    const use = kinds.length ? kinds : [...RECON_KINDS];
    const res = await withTenant(session.tenantId, (tx) => loadSystematicRecon(tx, session, month, use));
    if (!res) return new Response(JSON.stringify({ error: "month must be YYYY-MM" }), { status: 400 });
    const wb = XLSX.utils.book_new();
    for (const k of use) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(reconAoa(res, k)), `${k} ${res.month}`);
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    return new Response(new Uint8Array(buf), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="sip-stp-swp-reconciliation-${month}.xlsx"`,
      },
    });
  } catch (err: any) {
    return handleApiError(err);
  }
}
