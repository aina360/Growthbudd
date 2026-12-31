/** PATCH (rename, pin, or take the current conditions) and DELETE — one of the caller's OWN saved filters. */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { MAX_PARAMS } from "@/lib/saved-filters/core";
import { changeFilter, removeFilter, SavedFilterError } from "@/lib/saved-filters/service";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const Id = z.string().uuid();
const Body = z.object({ name: z.string().max(200).optional(), params: z.string().max(MAX_PARAMS).optional(), pinned: z.boolean().optional() });

export async function PATCH(req: NextRequest, ctx: Ctx) {
  try {
    const session = await requireSession();
    const id = Id.safeParse((await ctx.params).id);
    const body = Body.safeParse(await req.json().catch(() => ({})));
    if (!id.success || !body.success) return NextResponse.json({ error: "invalid input" }, { status: 400 });
    await withTenant(session.tenantId, (tx) => changeFilter(tx, session, id.data, body.data));
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof SavedFilterError) return NextResponse.json({ error: err.message }, { status: err.status });
    return handleApiError(err);
  }
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  try {
    const session = await requireSession();
    const id = Id.safeParse((await ctx.params).id);
    if (!id.success) return NextResponse.json({ error: "invalid input" }, { status: 400 });
    await withTenant(session.tenantId, (tx) => removeFilter(tx, session, id.data));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
