/**
 * POST /api/auth/device-login   Body { key } → { token, user }
 *
 * The app's fingerprint / Face ID sign-in: the phone has checked the person and
 * hands over the key it was given (lib/auth/device-key.ts). 401 means the key no
 * longer signs anyone in: the app drops it and asks for the password.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { signInWithDeviceKey } from "@/lib/auth/device-key";
import { enforce } from "@/lib/rate-limit";
import { handleApiError } from "@/lib/api/error-handler";

export const dynamic = "force-dynamic";

const Body = z.object({ key: z.string().min(20).max(200) });

export async function POST(req: NextRequest) {
  try {
    // Wide: a whole office signs in from one address, and a key cannot be guessed.
    const limited = enforce(req, "auth.device_login", { limit: 120, windowSec: 15 * 60 });
    if (limited) return limited;
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "key required" }, { status: 400 });
    const signedIn = await signInWithDeviceKey(parse.data.key);
    if (!signedIn) return NextResponse.json({ error: "Please sign in with your password." }, { status: 401 });
    return NextResponse.json(signedIn);
  } catch (err) {
    return handleApiError(err);
  }
}
