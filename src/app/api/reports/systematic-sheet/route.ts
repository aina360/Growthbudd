import { handleApiError } from "@/lib/api/error-handler";
/**
 * GET /api/reports/systematic-sheet?month=YYYY-MM&kinds=SIP,STP,SWP
 * The monthly SIP / STP / SWP sheet as Excel (flag systematicSheet).
 */
import { NextRequest } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { aoaToXlsx } from "@/lib/reports/workbook";
import { SYSTEMATIC_SHEET_FLAG, loadSystematicSheet, monthBounds, sheetAoa } from "@/lib/reports/systematic-sheet";

export const dynamic = "force-dynamic";

const KINDS = ["SIP", "STP", "SWP"] as const;

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    if ((await loadTenantLicense(session.tenantId)).featureFlags?.[SYSTEMATIC_SHEET_FLAG] !== true) {
      return new Response(JSON.stringify({ error: "not available" }), { status: 404 });
    }
    const url = new URL(req.url);
    const month = url.searchParams.get("month") ?? "";
    if (!monthBounds(month)) return new Response(JSON.stringify({ error: "month must be YYYY-MM" }), { status: 400 });
    const asked = (url.searchParams.get("kinds") ?? "SIP,STP,SWP").split(",").map((k) => k.trim().toUpperCase());
    const kinds = KINDS.filter((k) => asked.includes(k));
    const rows = await withTenant(session.tenantId, (tx) => loadSystematicSheet(tx, session, month, kinds.length ? kinds : [...KINDS]));
    return new Response(new Uint8Array(aoaToXlsx(sheetAoa(rows))), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="sip-stp-swp-${month}.xlsx"`,
      },
    });
  } catch (err: any) {
    return handleApiError(err);
  }
}
