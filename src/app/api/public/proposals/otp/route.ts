/**
 * POST /api/public/proposals/otp  { tokenId }
 *
 * Emails the client a 6-digit code to confirm their acceptance, when the firm
 * asks for one (lib/proposals/accept-otp). The code goes to the email on the
 * proposal, never to an address from the request.
 */

import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { publicEmailOtps, tenants } from "@/db/schema";
import { enforce, enforceLinkToken, PUBLIC_LINK_IP_CEILING } from "@/lib/rate-limit";
import { assertOpenForClient, loadProposalLink } from "@/lib/proposals/public-link";
import { acceptOtpEmail } from "@/lib/proposals/accept-otp";
import { OTP_RESEND_COOLDOWN_SEC, OTP_TTL_MS, generateOtpCode, hashOtpCode, maskEmail } from "@/lib/public-otp";
import { sendCodeEmail } from "@/lib/comms/send-with-fallback";
import { resolveEmailSender } from "@/lib/comms/sender";
import { emailLogoHeaderHtml } from "@/lib/comms/email-logo";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export async function POST(req: NextRequest) {
  try {
    const limited = enforce(req, "public.proposal-otp", PUBLIC_LINK_IP_CEILING);
    if (limited) return limited;
    const body = await req.json().catch(() => ({}));
    const tokenId = String(body.tokenId ?? "");
    const perToken = enforceLinkToken("public.proposal-otp", tokenId, 8);
    if (perToken) return perToken;

    const link = await loadProposalLink(tokenId, { allowUsed: false });
    assertOpenForClient(link.proposal);
    const p = link.proposal;
    const tenantId = link.token.tenantId!;
    const now = new Date();

    const out = await withTenant(tenantId, async (tx) => {
      const dest = await acceptOtpEmail(tx, tenantId, p);
      if (!dest) return { kind: "off" as const };
      const [prev] = await tx.select().from(publicEmailOtps).where(eq(publicEmailOtps.tokenId, link.token.id)).limit(1);
      if (prev && now.getTime() - prev.createdAt.getTime() < OTP_RESEND_COOLDOWN_SEC * 1000) {
        return { kind: "throttled" as const, retry: Math.ceil(OTP_RESEND_COOLDOWN_SEC - (now.getTime() - prev.createdAt.getTime()) / 1000) };
      }
      const code = generateOtpCode();
      const row = { email: dest, codeHash: hashOtpCode(code), expiresAt: new Date(now.getTime() + OTP_TTL_MS), attempts: 0, verifiedAt: null, createdAt: now };
      await tx
        .insert(publicEmailOtps)
        .values({ tenantId, tokenId: link.token.id, ...row })
        .onConflictDoUpdate({ target: publicEmailOtps.tokenId, set: row });
      const [t] = await tx.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
      let sender;
      try {
        sender = await resolveEmailSender(tx, tenantId, p.preparedByUserId ?? undefined);
      } catch {
        sender = { source: "resend" } as never;
      }
      return { kind: "send" as const, code, dest, tenant: t ?? null, sender };
    });

    if (out.kind === "off") return NextResponse.json({ required: false });
    if (out.kind === "throttled") {
      return NextResponse.json({ error: "Please wait a moment before asking for another code.", retryInSeconds: out.retry }, { status: 429 });
    }

    const firmName = out.tenant?.displayName ?? out.tenant?.legalName ?? "Your advisor";
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#0f172a;">
      ${emailLogoHeaderHtml(out.tenant?.logoUrl, firmName)}
      <p style="margin:0 0 8px;font-size:14px;">Your code to accept proposal ${esc(String(p.proposalNumber ?? ""))}:</p>
      <p style="margin:0 0 16px;font-size:32px;font-weight:700;letter-spacing:8px;font-family:Consolas,Menlo,monospace;">${esc(out.code)}</p>
      <p style="margin:0 0 4px;font-size:13px;color:#334155;">Valid for 10 minutes.</p>
      <p style="margin:0;font-size:13px;color:#334155;">If you did not ask for it, ignore this email — nothing is accepted without the code.</p>
      <p style="font-size:11px;color:#64748b;margin-top:20px;border-top:1px solid #e2e8f0;padding-top:10px;">${esc(firmName)}</p>
    </div>`;
    try {
      await sendCodeEmail({
        tenantId,
        tokens: {},
        rendered: {
          subject: `${firmName} — your code to accept the proposal`,
          text: `Your code to accept proposal ${p.proposalNumber ?? ""} is ${out.code}. Valid for 10 minutes. If you did not ask for it, ignore this email.`,
          tokens: {},
        },
        recipient: out.dest,
        category: "transactional",
        inlineHtml: html,
        idempotencyKey: `propotp:${link.token.id}:${now.getTime()}`,
      }, out.sender as never, firmName);
    } catch (e) {
      console.error(`[proposals/otp] send failed for token ${link.token.id}:`, (e as Error)?.message);
      return NextResponse.json({ error: "Couldn't send the code right now — please try again in a minute." }, { status: 502 });
    }
    return NextResponse.json({ required: true, sentTo: maskEmail(out.dest) });
  } catch (err: any) {
    const status = typeof err?.status === "number" ? err.status : 400;
    return NextResponse.json({ error: err?.message ?? "Something went wrong" }, { status });
  }
}
