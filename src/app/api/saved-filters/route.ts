/**
 * GET  /api/saved-filters?list=/dashboard/leads[&counts=1] — the caller's OWN saved filters for a list.
 * POST /api/saved-filters — { list, name, params } saves one; { list, import: [...] } takes in
 *      the filters a browser had been keeping for itself.
 * Hard-scoped to session.userId: nothing here shows or changes anyone else's.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { LIST_KEY_RE, MAX_PARAMS, type SavedFilter } from "@/lib/saved-filters/core";
import { countSaved } from "@/lib/saved-filters/counts";
import { importFilters, listSaved, saveFilter, SavedFilterError } from "@/lib/saved-filters/service";

export const dynamic = "force-dynamic";

const List = z.string().regex(LIST_KEY_RE);
const Item = z.object({ name: z.string().max(200), params: z.string().max(MAX_PARAMS) });
const Body = z.union([
  z.object({ list: List, import: z.array(Item.extend({ pinned: z.boolean().optional() })).max(100) }),
  Item.extend({ list: List }),
]);

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const list = List.safeParse(req.nextUrl.searchParams.get("list"));
    if (!list.success) return NextResponse.json({ error: "invalid input" }, { status: 400 });
    const rows = await withTenant(session.tenantId, (tx) => listSaved(tx, session, list.data));
    const counts = req.nextUrl.searchParams.get("counts") === "1"
      ? await countSaved(session, list.data, rows.map((r) => r.params))
      : rows.map(() => null);
    const filters: SavedFilter[] = rows.map((r, i) => ({ ...r, count: counts[i] }));
    return NextResponse.json({ filters });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    const body = Body.safeParse(await req.json().catch(() => ({})));
    if (!body.success) return NextResponse.json({ error: "invalid input" }, { status: 400 });
    const b = body.data;
    await withTenant(session.tenantId, async (tx) => {
      if ("import" in b) await importFilters(tx, session, b.list, b.import);
      else await saveFilter(tx, session, b.list, b.name, b.params);
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof SavedFilterError) return NextResponse.json({ error: err.message }, { status: err.status });
    return handleApiError(err);
  }
}
