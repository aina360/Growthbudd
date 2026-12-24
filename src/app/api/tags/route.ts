import { handleApiError } from "@/lib/api/error-handler";
/**
 * GET  /api/tags — the firm's tags, most used first (suggestions while typing).
 * POST /api/tags { subject, ids, add?, remove? } — put a tag on, or take it off,
 *      one record or many. Records outside the person's own edit rights are left
 *      alone and simply not counted (lib/tags/server.ts).
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { cleanTag } from "@/lib/tags/core";
import { changeTags, loadFirmTags } from "@/lib/tags/server";

export const dynamic = "force-dynamic";

const Body = z.object({
  subject: z.enum(["lead", "investor"]),
  ids: z.array(z.string().uuid()).min(1).max(2000),
  add: z.string().max(200).optional(),
  remove: z.string().max(200).optional(),
}).refine((b) => !!cleanTag(b.add ?? "") || !!cleanTag(b.remove ?? ""), { message: "Type a tag first." });

export async function GET() {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["lead.view.all", "lead.view.assigned", "investor.view.all", "investor.view.assigned"], session.permissions);
    const tags = await withTenant(session.tenantId, (tx) => loadFirmTags(tx, session.tenantId));
    return NextResponse.json({ tags });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid body" }, { status: 400 });
    const b = parsed.data;
    if (b.subject === "lead") requireAny(session.roles, ["lead.edit.all", "lead.edit.assigned"], session.permissions);
    else requireAny(session.roles, ["investor.edit.all", "investor.edit.assigned"], session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);

    const out = await withTenant(session.tenantId, async (tx) => {
      const ids = [...new Set(b.ids)];
      const r = await changeTags(tx, session, { subject: b.subject, ids, add: b.add, remove: b.remove });
      const meta = clientMetaFromHeaders(req.headers);
      // One record: its own history line. Many: one line holding what each had.
      if (ids.length === 1 && r.changed[0]) {
        await recordAudit(tx, {
          tenantId: session.tenantId, actorUserId: session.userId, action: `${b.subject}.update`,
          entityType: b.subject, entityId: ids[0], before: { tags: r.changed[0].before }, after: { tags: r.changed[0].tags }, ...meta,
        });
      } else if (r.changed.length) {
        await recordAudit(tx, {
          tenantId: session.tenantId, actorUserId: session.userId, action: `${b.subject}.bulk.tags`,
          entityType: b.subject, entityId: r.changed[0].id,
          before: Object.fromEntries(r.changed.map((c) => [c.id, c.before])),
          after: { added: r.tag, removed: b.remove ?? null, count: r.changed.length }, ...meta,
        });
      }
      return { changed: r.changed.length, tags: ids.length === 1 ? r.changed[0]?.tags ?? null : null };
    });
    return NextResponse.json(out);
  } catch (err) {
    return handleApiError(err);
  }
}
