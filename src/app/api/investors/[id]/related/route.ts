/**
 * The rows behind the client page's related-list cards (every firm since
 * Design B, 2026-12-16).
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
import {
  isRelatedListKey,
  loadInsuranceBrief,
  loadRelatedPreviews,
  loadRelatedRows,
  type RelatedListKey,
  type RelatedRow,
} from "@/lib/investors/related-lists";
import { can } from "@/lib/auth/rbac";
import { seesQuotes } from "@/lib/insurance/rfq/service";
import { amountFields, MONEY_LISTS } from "@/lib/investors/amounts";
import { ownIds } from "@/lib/insurance/staff-line";

export const dynamic = "force-dynamic";

/** Which money column holds an AUM figure, per list. */
const AUM_COLUMN: Partial<Record<RelatedListKey, number>> = { holdings: 3, family: 2 };

/** Lists with an insurance line: the other line's rows show, without a link, to someone who works on one line. */
const LINE_KIND: Partial<Record<RelatedListKey, "policy" | "claim" | "opportunity">> = { insurance: "policy", claims: "claim", opportunities: "opportunity", rfqs: "opportunity", quotations: "opportunity" };

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await requireSession();
    const license = await loadTenantLicense(session.tenantId, session.roles);
    const { amounts, showAum, showSip } = amountFields(license, session);
    const hidden = new Set<RelatedListKey>();
    if (!amounts) for (const k of MONEY_LISTS) if (isRelatedListKey(k)) hidden.add(k);
    if (!can(session.roles, "insurance.claims.view", session.permissions)) hidden.add("claims");
    if (!(await seesQuotes(session))) for (const k of ["rfqs", "quotations"] as const) hidden.add(k);
    if (!(isFieldAllowed(license, "investor", "risk_profile") || isFieldAllowed(license, "investor", "risk"))) hidden.add("risk_profiles");
    if (!showSip) hidden.add("sips");
    if (!(isFieldAllowed(license, "investor", "nominee_name") || isFieldAllowed(license, "investor", "nominee"))) hidden.add("nominees");

    const seesPolicies = can(session.roles, "insurance.view", session.permissions);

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
        const out = await loadRelatedPreviews(tx, session.tenantId, id, seesPolicies ? keys : keys.filter((k) => k !== "insurance"));
        return NextResponse.json({ previews: out });
      }

      if (!isRelatedListKey(list) || hidden.has(list)) {
        return NextResponse.json({ error: "Unknown list" }, { status: 400 });
      }
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 5, 1), 50);
      const offset = Math.max(Number(url.searchParams.get("offset")) || 0, 0);
      // Without "View insurance policies": that there is cover, and when it renews.
      if (list === "insurance" && !seesPolicies) return NextResponse.json(await loadInsuranceBrief(tx, session.tenantId, id, limit, offset));
      const { columns, rows } = await loadRelatedRows(tx, session.tenantId, id, list, limit, offset);
      const kind = LINE_KIND[list];
      const own = kind ? await ownIds(tx, session, kind, rows.map((r) => r.id)) : null;
      return NextResponse.json({ columns, rows: gate(list, own ? rows.map((r) => (own.has(r.id) ? r : { ...r, href: undefined })) : rows) });
    });
  } catch (err) {
    return handleApiError(err);
  }
}
