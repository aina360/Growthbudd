/**
 * PATCH /api/custom-fields/values  { entity, recordId, values }
 *   Save MFD custom-field values onto a lead or client. Values are validated
 *   against the firm's field definitions (unknown keys dropped, coerced by type)
 *   and stored in the record's `custom_fields` jsonb. Respects the same edit
 *   permission as the record itself.
 *   A field hidden by its "Show only when" rule and left out of the request
 *   keeps its saved value.
 *   `only` saves just those keys and keeps the rest. For a firm with
 *   groupCodeFamily, a client's Family (lookup) field also puts the client into
 *   that family (lib/families/group-code).
 */

import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap, requireAny, can } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { leads, investors } from "@/db/schema";
import { loadEditableLead } from "@/lib/leads/access";
import { isInsuranceTeamClient } from "@/lib/investors/access";
import { loadCustomFieldDefs, sanitizeCustomFields, patchCustomFields } from "@/lib/custom-fields/values";
import { keepHidden } from "@/lib/custom-fields/visibility";
import { groupCodeFamilyEnabled, mapClientByGroupCode } from "@/lib/families/group-code";
import { familyAddressEnabled } from "@/lib/families/address-server";
import { clientMetaFromHeaders } from "@/lib/audit";
import { handleApiError } from "@/lib/api/error-handler";

export const dynamic = "force-dynamic";

const Body = z.object({
  entity: z.enum(["lead", "investor"]),
  recordId: z.string().uuid(),
  values: z.record(z.string(), z.any()).default({}),
  only: z.array(z.string().max(80)).max(100).optional(),
});

export async function POST(req: NextRequest) { return PATCH(req); }

export async function PATCH(req: NextRequest) {
  try {
    const session = await requireSession();
    await assertActiveLicense(session.tenantId, session.roles);
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body", issues: parse.error.issues }, { status: 400 });
    const { entity, recordId, values, only } = parse.data;

    if (entity === "lead") requireAny(session.roles, ["lead.edit.all", "lead.edit.assigned"], session.permissions);
    // Mirrors the lead branch: an assigned-only RM may edit THEIR client's
    // custom fields. Ownership is enforced on the row itself below.
    else requireAny(session.roles, ["investor.edit.all", "investor.edit.assigned"], session.permissions);

    const groupCodes = entity === "investor" && (await groupCodeFamilyEnabled(session));
    const ownFamilyDetails = groupCodes && (await familyAddressEnabled(session));
    let unmatched: string | null = null;

    const result = await withTenant(session.tenantId, async (tx) => {
      // Sanitize against the firm's definitions for this entity.
      const defs = await loadCustomFieldDefs(tx, session.tenantId, entity);
      const sent = sanitizeCustomFields(defs, values);
      let clean = sent;

      if (entity === "lead") {
        // Enforces the caller can edit THIS lead (branch / ownership scoping).
        await loadEditableLead(tx, session, recordId);
        const [lead] = await tx.select({ customFields: leads.customFields }).from(leads).where(eq(leads.id, recordId)).limit(1);
        const before = (lead?.customFields ?? {}) as Record<string, unknown>;
        if (only) clean = patchCustomFields(before, sent, only);
        clean = keepHidden(defs, clean, values, before);
        await tx.update(leads).set({ customFields: clean, updatedAt: new Date() } as any).where(eq(leads.id, recordId));
      } else {
        const [inv] = await tx
          .select({ id: investors.id, rmId: investors.rmId, branchId: investors.branchId, customFields: investors.customFields })
          .from(investors)
          .where(eq(investors.id, recordId))
          .limit(1);
        if (!inv) throw Object.assign(new Error("client not found"), { status: 404 });
        if (!can(session.roles, "investor.edit.all", session.permissions)) {
          const branchScoped =
            !session.roles.includes("owner") && session.roles.includes("branch_head") && !!session.branchId;
          if (branchScoped) {
            if (inv.branchId !== session.branchId) {
              throw Object.assign(new Error("forbidden: client is in another branch"), { status: 403 });
            }
          } else if (inv.rmId !== session.userId && !(await isInsuranceTeamClient(tx, session, { id: recordId, rmId: inv.rmId }))) {
            throw Object.assign(new Error("forbidden: client is not assigned to you"), { status: 403 });
          }
        }
        const before = (inv.customFields ?? {}) as Record<string, unknown>;
        if (only) clean = patchCustomFields(before, sent, only);
        clean = keepHidden(defs, clean, values, before);
        await tx.update(investors).set({ customFields: clean, updatedAt: new Date() } as any).where(eq(investors.id, recordId));

        // A family picked (or changed) here: the client joins it.
        if (groupCodes) {
          for (const d of defs) {
            if (d.type !== "family") continue;
            const value = typeof clean[d.key] === "string" ? (clean[d.key] as string) : "";
            if (!value || (!only?.includes(d.key) && value === before[d.key])) continue;
            const mapped = await mapClientByGroupCode(tx, session, {
              investorId: recordId, value, clientMeta: clientMetaFromHeaders(req.headers), ownFamilyDetails,
            });
            if (!mapped) unmatched = value;
          }
        }
      }
      return clean;
    });

    return NextResponse.json({
      ok: true,
      customFields: result,
      ...(unmatched ? { note: `Saved, but no single family matches "${unmatched}", so the client was not added to a family.` } : {}),
    });
  } catch (err: any) {
    return handleApiError(err);
  }
}
