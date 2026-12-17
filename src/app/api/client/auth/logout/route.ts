/** POST /api/client/auth/logout — end the client's session. */
import { NextResponse } from "next/server";
import { CLIENT_COOKIE, VIEW_COOKIE } from "@/lib/client-portal/core";
import { endClientSession } from "@/lib/client-portal/session";

export const dynamic = "force-dynamic";

export async function POST() {
  await endClientSession();
  const res = NextResponse.json({ ok: true });
  res.cookies.set(CLIENT_COOKIE, "", { path: "/", maxAge: 0 });
  res.cookies.set(VIEW_COOKIE, "", { path: "/", maxAge: 0 });
  return res;
}
