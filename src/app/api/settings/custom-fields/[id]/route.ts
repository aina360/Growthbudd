/**
 * PATCH  /api/settings/custom-fields/[id]  — edit a definition (label/options/
 *   required/sort_order). DELETE removes it. Firm-admin only. (The key + entity
 *   are immutable so stored values stay addressable.)
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { customFieldDefs } from "@/db/schema";
import { handleApiError } from "@/lib/api/error-handler";
import { showWhenProblem } from "@/lib/custom-fields/visibility";

export const dynamic = "force-dynamic";

const PatchBody = z.object({
  label: z.string().min(1).max(80).optional(),
  options: z.array(z.string().min(1).max(80)).max(50).nullable().optional(),
  required: z.boolean().optional(),
  section: z.string().trim().max(60).nullable().optional(),
  showInHeader: z.boolean().optional(),
  allowGlobalSearch: z.boolean().optional(),
  // Show only while another field of the same entity holds one of these answers; null = always.
  showWhen: z.object({ field: z.string().max(80), in: z.array(z.string().max(80)).max(50) }).nullable().optional(),
  sortOrder: z.number().int().min(0).optional(),
  // The one type change allowed: a plain Text field becomes a Family lookup (or back). Both keep a
  // string, so stored values stay as they are.
  type: z.enum(["text", "family"]).optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await requireSession();
    requireCap(session.roles, "settings.users", session.permissions);
    const parse = PatchBody.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body", issues: parse.error.issues }, { status: 400 });
    const patch: any = { updatedAt: new Date() };
    for (const k of ["label", "options", "required", "sortOrder"] as const) {
      if (parse.data[k] !== undefined) patch[k] = parse.data[k];
    }
    if (parse.data.section !== undefined) patch.section = parse.data.section || null;
    if (parse.data.allowGlobalSearch !== undefined) patch.allowGlobalSearch = parse.data.allowGlobalSearch;
    await withTenant(session.tenantId, async (tx) => {
      // Only a client field can be shown in the client's header.
      if (parse.data.showInHeader !== undefined) {
        const [d] = await tx.select({ entity: customFieldDefs.entity }).from(customFieldDefs)
          .where(and(eq(customFieldDefs.id, id), eq(customFieldDefs.tenantId, session.tenantId)));
        patch.showInHeader = d?.entity === "investor" && parse.data.showInHeader;
      }
      if (parse.data.type !== undefined) {
        const [d] = await tx.select({ type: customFieldDefs.type }).from(customFieldDefs)
          .where(and(eq(customFieldDefs.id, id), eq(customFieldDefs.tenantId, session.tenantId)));
        if (!d) throw Object.assign(new Error("field not found"), { status: 404 });
        if (d.type !== "text" && d.type !== "family") {
          throw Object.assign(new Error("Only a Text field can become a Family lookup."), { status: 400 });
        }
        patch.type = parse.data.type;
      }
      const rule = parse.data.showWhen;
      if (rule === null) patch.showWhen = null;
      else if (rule) {
        const all = await tx.select({
          id: customFieldDefs.id, entity: customFieldDefs.entity, key: customFieldDefs.key,
          type: customFieldDefs.type, options: customFieldDefs.options, showWhen: customFieldDefs.showWhen,
        }).from(customFieldDefs).where(eq(customFieldDefs.tenantId, session.tenantId));
        const self = all.find((d) => d.id === id);
        if (!self) throw Object.assign(new Error("field not found"), { status: 404 });
        const problem = showWhenProblem(rule, self.key, all.filter((d) => d.entity === self.entity));
        if (problem) throw Object.assign(new Error(problem), { status: 400 });
        patch.showWhen = rule;
      }
      await tx.update(customFieldDefs).set(patch)
        .where(and(eq(customFieldDefs.id, id), eq(customFieldDefs.tenantId, session.tenantId)));
    });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await requireSession();
    requireCap(session.roles, "settings.users", session.permissions);
    await withTenant(session.tenantId, async (tx) => {
      await tx.delete(customFieldDefs).where(and(eq(customFieldDefs.id, id), eq(customFieldDefs.tenantId, session.tenantId)));
    });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return handleApiError(err);
  }
}
