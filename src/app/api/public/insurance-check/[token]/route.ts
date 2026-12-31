/**
 * /api/public/insurance-check/[token] — the client reads the insurer's
 * proposal (GET) and confirms it or says what to correct (POST { ok, note }).
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { answerPublicCheck, publicProposalFile } from "@/lib/insurance/issuance/client-form";
import { IssuanceError } from "@/lib/insurance/issuance/core";
import { enforce, enforceLinkToken, PUBLIC_LINK_IP_CEILING } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ token: string }> };
const Answer = z.object({ ok: z.boolean(), note: z.string().trim().max(2000).default("") }).refine((a) => a.ok || a.note, { message: "Please write what to correct." });
const wrong = (e: unknown) => {
  if (e instanceof IssuanceError) return NextResponse.json({ error: e.message }, { status: e.status });
  console.error("[public proposal check]", e);
  return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
};

export async function GET(req: NextRequest, { params }: Ctx) {
  const { token } = await params;
  const limited = enforce(req, "public.insurance-check", PUBLIC_LINK_IP_CEILING) ?? enforceLinkToken("public.insurance-check.file", token, 60);
  if (limited) return limited;
  try {
    const f = await publicProposalFile(token);
    return new NextResponse(f.bytes as unknown as BodyInit, {
      headers: { "Content-Type": f.type, "Content-Length": String(f.bytes.length), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline; filename=\"Proposal\"" },
    });
  } catch (e) {
    return wrong(e);
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const { token } = await params;
  const limited = enforce(req, "public.insurance-check", PUBLIC_LINK_IP_CEILING) ?? enforceLinkToken("public.insurance-check", token, 20);
  if (limited) return limited;
  try {
    const parsed = Answer.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });
    await answerPublicCheck(token, parsed.data.ok, parsed.data.note);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return wrong(e);
  }
}
