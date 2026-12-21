import { handleApiError } from "@/lib/api/error-handler";
/**
 * Star / unstar a template for the signed-in person (migration 0389).
 * POST stars it, DELETE removes the star. Anyone who can see templates may
 * keep their own favourites; nobody else's are touched.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny, type Capability } from "@/lib/auth/rbac";
import { templateFavourites, templates } from "@/db/schema";

const READ_CAPS: Capability[] = ["template.view", "template.edit", "communication.send", "workflow.edit"];

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireAny(session.roles, READ_CAPS, session.permissions);
    const ok = await withTenant(session.tenantId, async (tx) => {
      const tpl = (await tx
        .select({ id: templates.id })
        .from(templates)
        .where(and(eq(templates.id, id), eq(templates.tenantId, session.tenantId)))
        .limit(1))[0];
      if (!tpl) return false;
      await tx
        .insert(templateFavourites)
        .values({ tenantId: session.tenantId, userId: session.userId, templateId: id })
        .onConflictDoNothing();
      return true;
    });
    if (!ok) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json({ favourite: true });
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireAny(session.roles, READ_CAPS, session.permissions);
    await withTenant(session.tenantId, (tx) =>
      tx
        .delete(templateFavourites)
        .where(
          and(
            eq(templateFavourites.tenantId, session.tenantId),
            eq(templateFavourites.userId, session.userId),
            eq(templateFavourites.templateId, id)
          )
        )
    );
    return NextResponse.json({ favourite: false });
  } catch (err: any) {
    return handleApiError(err);
  }
}
