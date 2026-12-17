/**
 * NSE's payment callback (UPI / net banking) for one order. The token in the
 * path is the order's own random payment token; the body is NEVER trusted —
 * the callback only makes us ask NSE where the payment stands. Public (no
 * session), like every /api/webhooks/ route.
 */
import { NextRequest, NextResponse } from "next/server";
import { onPaymentCallback } from "@/lib/nse/service";

export const dynamic = "force-dynamic";

async function handle(token: string) {
  try {
    await onPaymentCallback(token);
  } catch (e) {
    console.warn("[nse-payment] callback check failed", e);
  }
  // Same answer whether or not the token matched: nothing to learn from probing.
  return NextResponse.json({ ok: true });
}

export async function POST(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  return handle((await params).token);
}

/** Net banking may send the client's browser back here: thank them, plainly. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  await handle((await params).token);
  return new NextResponse(
    '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Payment</title>' +
      '<body style="font-family:system-ui,sans-serif;max-width:28rem;margin:4rem auto;padding:0 1rem;color:#1f2937">' +
      "<h1 style=\"font-size:1.25rem\">Thank you</h1><p>Your payment has gone to NSE. Your advisor will confirm once NSE reports it. You can close this window.</p></body>",
    { headers: { "content-type": "text/html; charset=utf-8" } }
  );
}
