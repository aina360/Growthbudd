/**
 * GET /api/client/nse/schemes?q=&for=purchase|sip — the client searches the
 * firm's NSE fund list (regular plans only), with each fund's category. No
 * suggestions: the client names the fund.
 */
import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { readClientSession } from "@/lib/client-portal/session";
import { searchClientSchemes } from "@/lib/client-portal/nse";
import { enforce } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const limited = enforce(req, "client.nse.schemes", { limit: 120, windowSec: 600 });
  if (limited) return limited;
  const s = await readClientSession();
  if (!s) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 80);
  if (q.length < 3) return NextResponse.json({ schemes: [] });
  const purpose = req.nextUrl.searchParams.get("for") === "sip" ? "sip" : "purchase";
  const schemes = await withTenant(s.tenantId, (tx) => searchClientSchemes(tx, s.tenantId, q, purpose));
  return NextResponse.json({ schemes });
}
