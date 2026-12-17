/**
 * The client login for one client (lib/client-portal):
 *   GET   → status + the sign-in link
 *   POST  { channel: "email" | "whatsapp" | "copy" } → invite (email is sent;
 *         WhatsApp returns a wa.me link for the RM's own WhatsApp)
 *   PATCH { disabled } → switch it off / on for this client (off ends their sessions)
 */
import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { assertInvestorAccess } from "@/lib/investors/access";
import { handleApiError } from "@/lib/api/error-handler";
import { recordAudit } from "@/lib/audit";
import { sendCodeEmail } from "@/lib/comms/send-with-fallback";
import { resolveEmailSender } from "@/lib/comms/sender";
import { emailLogoHeaderHtml } from "@/lib/comms/email-logo";
import { clientLoginStatus, firmLoginLink, markInvited, setClientDisabled } from "@/lib/client-portal/staff";

export const dynamic = "force-dynamic";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

async function guard(id: string) {
  const session = await requireSession();
  await assertInvestorAccess(session, id);
  return session;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await guard(id);
    const out = await withTenant(session.tenantId, async (tx) => ({
      status: await clientLoginStatus(tx, session.tenantId, id),
      link: await firmLoginLink(tx, session.tenantId),
    }));
    if (!out.status) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json(out);
  } catch (e) { return handleApiError(e); }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await guard(id);
    requireAny(session.roles, ["investor.edit.all", "investor.edit.assigned"], session.permissions);
    const parsed = z.object({ channel: z.enum(["email", "whatsapp", "copy"]) }).safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "invalid input" }, { status: 400 });
    const channel = parsed.data.channel;

    const ctx = await withTenant(session.tenantId, async (tx) => {
      const status = await clientLoginStatus(tx, session.tenantId, id);
      if (!status) return null;
      const inv = (await tx.execute(sql`SELECT name, email, phone, whatsapp_phone FROM investors WHERE id = ${id}::uuid`)).rows[0] as
        | { name: string; email: string | null; phone: string | null; whatsapp_phone: string | null }
        | undefined;
      const firm = (await tx.execute(sql`SELECT display_name, legal_name, logo_url, arn FROM tenants WHERE id = ${session.tenantId}::uuid`)).rows[0] as
        | { display_name: string | null; legal_name: string | null; logo_url: string | null; arn: string | null }
        | undefined;
      const link = await firmLoginLink(tx, session.tenantId);
      const sender = await resolveEmailSender(tx, session.tenantId, session.userId).catch(() => ({ source: "resend" }));
      return { status, inv, firm, link, sender };
    });
    if (!ctx) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (!ctx.status.firmEnabled) return NextResponse.json({ error: "Client login is off for the firm. Switch it on in Settings → Client login." }, { status: 409 });
    if (ctx.status.disabled) return NextResponse.json({ error: "Client login is switched off for this client." }, { status: 409 });

    const firmName = ctx.firm?.display_name ?? ctx.firm?.legal_name ?? "Your distributor";
    const first = String(ctx.inv?.name ?? "").split(/\s+/)[0] || "there";
    const text = `Hi ${first}, you can now see your investments, goals and reports with ${firmName} online. Sign in with the code we send to your registered mobile or email: ${ctx.link}`;
    let waMeUrl: string | null = null;

    if (channel === "email") {
      if (!ctx.inv?.email) return NextResponse.json({ error: "No email on file for this client." }, { status: 400 });
      const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#0f172a;">
        ${emailLogoHeaderHtml(ctx.firm?.logo_url, firmName)}
        <p>Hi ${esc(first)},</p>
        <p>You can now see your investments, SIPs, goals and statements with ${esc(firmName)} online, any time.</p>
        <p>Sign in with the code we send to your registered mobile or email. There is no password to remember.</p>
        <p style="margin:18px 0;"><a href="${esc(ctx.link)}" style="background:#0e2557;color:#fff;text-decoration:none;padding:11px 20px;border-radius:8px;font-weight:600;display:inline-block;">Open my investments</a></p>
        <div style="margin-top:22px;padding-top:12px;border-top:1px solid #e2e8f0;font-size:11px;color:#94a3b8;line-height:1.6;">
          <div><strong style="color:#64748b;">${esc(firmName)}</strong> · AMFI-registered Mutual Fund Distributor${ctx.firm?.arn ? ` · ${esc(ctx.firm.arn)}` : ""}</div>
          <div>Mutual fund investments are subject to market risks; read all scheme-related documents carefully.</div>
        </div>
      </div>`;
      try {
        await sendCodeEmail({
          tenantId: session.tenantId, tokens: {}, recipient: ctx.inv.email, category: "transactional", inlineHtml: html,
          rendered: { subject: `Your investments with ${firmName}, online`, text, tokens: {} },
          idempotencyKey: `client-login-invite:${id}:${Date.now()}`,
        }, ctx.sender, firmName);
      } catch (e) {
        return NextResponse.json({ error: `The email could not be sent: ${String((e as Error)?.message ?? e).slice(0, 120)}` }, { status: 502 });
      }
    } else if (channel === "whatsapp") {
      const phone = String(ctx.inv?.whatsapp_phone || ctx.inv?.phone || "").replace(/\D/g, "");
      if (phone.length < 10) return NextResponse.json({ error: "No mobile on file for this client." }, { status: 400 });
      waMeUrl = `https://wa.me/${phone.length === 10 ? `91${phone}` : phone}?text=${encodeURIComponent(text)}`;
    }

    await withTenant(session.tenantId, async (tx) => {
      await markInvited(tx, session.tenantId, id, session.userId);
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "client_login.invite", entityType: "investor", entityId: id, meta: { channel },
      });
    });
    return NextResponse.json({ ok: true, link: ctx.link, waMeUrl, text });
  } catch (e) { return handleApiError(e); }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await guard(id);
    requireAny(session.roles, ["investor.edit.all", "investor.edit.assigned"], session.permissions);
    const parsed = z.object({ disabled: z.boolean() }).safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "invalid input" }, { status: 400 });
    await withTenant(session.tenantId, async (tx) => {
      await setClientDisabled(tx, session.tenantId, id, parsed.data.disabled, session.userId);
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: parsed.data.disabled ? "client_login.disable" : "client_login.enable",
        entityType: "investor", entityId: id,
      });
    });
    return NextResponse.json({ ok: true });
  } catch (e) { return handleApiError(e); }
}
