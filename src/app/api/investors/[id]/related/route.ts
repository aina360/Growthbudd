/**
 * The rows behind the client page's related-list cards (We Care; flag
 * clientRelatedList — design B1, 2026-12-16).
 *
 *   GET /api/investors/:id/related?list=<key>&offset=0&limit=5   one list's rows
 *   GET /api/investors/:id/related?previews=<key>,<key>           each card's one-line preview
 *
 * The viewer must be able to open the client (loadViewableInvestor), and the
 * firm's field gates hold here as on the page: no risk profiles, SIPs or
 * nominees where those fields are switched off, and no AUM figure in the
 * folio or family lists without the AUM field.
 */
import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { isFieldAllowed } from "@/lib/auth/field-gate";
import { handleApiError } from "@/lib/api/error-handler";
import { loadViewableInvestor } from "@/lib/investors/access";
import { CLIENT_RELATED_LIST_FLAG } from "@/lib/investors/related-counts";
import {
  isRelatedListKey,
  loadRelatedPreviews,
  loadRelatedRows,
  type RelatedListKey,
  type RelatedRow,
} from "@/lib/investors/related-lists";

export const dynamic = "force-dynamic";

/** Which money column holds an AUM figure, per list. */
const AUM_COLUMN: Partial<Record<RelatedListKey, number>> = { holdings: 3, family: 2 };

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await requireSession();
    const license = await loadTenantLicense(session.tenantId, session.roles);
    if (license.featureFlags?.[CLIENT_RELATED_LIST_FLAG] !== true) {
      return NextResponse.json({ error: "Not available" }, { status: 404 });
    }
    const showAum = isFieldAllowed(license, "investor", "aum");
    const hidden = new Set<RelatedListKey>();
    if (!(isFieldAllowed(license, "investor", "risk_profile") || isFieldAllowed(license, "investor", "risk"))) hidden.add("risk_profiles");
    if (!(isFieldAllowed(license, "investor", "active_sip_amount") || isFieldAllowed(license, "investor", "sip"))) hidden.add("sips");
    if (!(isFieldAllowed(license, "investor", "nominee_name") || isFieldAllowed(license, "investor", "nominee"))) hidden.add("nominees");

    const url = new URL(req.url);
    const previews = url.searchParams.get("previews");
    const list = url.searchParams.get("list") ?? "";

    return await withTenant(session.tenantId, async (tx) => {
      const inv = await loadViewableInvestor(tx, session, id);
      if (!inv) return NextResponse.json({ error: "Client not found" }, { status: 404 });

      const gate = (key: RelatedListKey, rows: RelatedRow[]) => {
        const col = AUM_COLUMN[key];
        if (showAum || col == null) return rows;
        return rows.map((r) => ({ ...r, cells: r.cells.map((c, k) => (k === col ? { text: "—", muted: true } : c)) }));
      };

      if (previews != null) {
        const keys = previews.split(",").filter(isRelatedListKey).filter((k) => !hidden.has(k));
        // A preview is a row's first two cells; no list puts AUM there.
        const out = await loadRelatedPreviews(tx, session.tenantId, id, keys);
        return NextResponse.json({ previews: out });
      }

      if (!isRelatedListKey(list) || hidden.has(list)) {
        return NextResponse.json({ error: "Unknown list" }, { status: 400 });
      }
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 5, 1), 50);
      const offset = Math.max(Number(url.searchParams.get("offset")) || 0, 0);
      const { columns, rows } = await loadRelatedRows(tx, session.tenantId, id, list, limit, offset);
      return NextResponse.json({ columns, rows: gate(list, rows) });
    });
  } catch (err) {
    return handleApiError(err);
  }
}
