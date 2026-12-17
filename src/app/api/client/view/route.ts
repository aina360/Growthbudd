/** POST /api/client/view — look at another family member the client may see. */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { VIEW_COOKIE } from "@/lib/client-portal/core";
import { cookieOptions, readClientSession } from "@/lib/client-portal/session";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const s = await readClientSession();
  if (!s) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  const parsed = z.object({ investorId: z.string().uuid() }).safeParse(await req.json().catch(() => ({})));
  if (!parsed.success || !s.members.some((m) => m.id === parsed.data.investorId)) {
    return NextResponse.json({ error: "You cannot open that record." }, { status: 403 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(VIEW_COOKIE, parsed.data.investorId, cookieOptions);
  return res;
}
