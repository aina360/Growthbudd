/**
 * POST   /api/auth/device-key   → { key }   (Authorization: Bearer) this phone may sign in with fingerprint / Face ID
 * DELETE /api/auth/device-key   Body { key }  turn it off
 *
 * What the key is and what ends it: lib/auth/device-key.ts.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { createDeviceKey, endDeviceKey } from "@/lib/auth/device-key";
import { enforce, enforceKeyed } from "@/lib/rate-limit";
import { handleApiError } from "@/lib/api/error-handler";

export const dynamic = "force-dynamic";

const Body = z.object({ key: z.string().min(20).max(200) });

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    if (!session.mobile) return NextResponse.json({ error: "Only for the mobile app." }, { status: 400 });
    const limited = enforceKeyed("auth.device_key", `user:${session.userId}`, { limit: 20, windowSec: 60 * 60 });
    if (limited) return limited;
    const key = await createDeviceKey(session, {
      userAgent: req.headers.get("user-agent") ?? "",
      ip: (req.headers.get("x-forwarded-for")?.split(",")[0] ?? "").trim() || null,
    });
    if (!key) return NextResponse.json({ error: "Not available for this login." }, { status: 403 });
    return NextResponse.json({ key });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const limited = enforce(req, "auth.device_key_end", { limit: 120, windowSec: 15 * 60 });
    if (limited) return limited;
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "key required" }, { status: 400 });
    await endDeviceKey(parse.data.key);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
