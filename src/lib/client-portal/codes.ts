/**
 * One-time sign-in codes for the client login (client_login_codes, 0364).
 * Callers are inside withTenant for the firm. Only a keyed hash of the code is
 * stored (lib/public-otp.ts); 10 minutes, 5 wrong tries, 60 s between sends
 * and at most 5 sends an hour to one destination.
 *
 * A destination that is no client's gets a row too, holding a code nobody was
 * sent and nothing typed can match. The waits, the tries left and the expiry
 * are then the same for every number, so none of them says who is a client.
 */
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { firstOf } from "./rows";
import type { TemplateVersion } from "@/db/schema";
import { generateOtpCode, hashOtpCode, otpHashMatches } from "@/lib/public-otp";
import { smsOtpConfig } from "@/lib/onboarding/mobile-otp";
import { smsAdapter } from "@/lib/comms/adapters/msg91";
import { sendCodeEmail } from "@/lib/comms/send-with-fallback";
import { resolveEmailSender } from "@/lib/comms/sender";
import { emailLogoHeaderHtml } from "@/lib/comms/email-logo";
import { CODE_MAX_ATTEMPTS, CODE_RESEND_SEC, CODE_TTL_MS, canSendCode, type Channel } from "./core";

type CodeRow = {
  id: string; code_hash: string; expires_at: Date; attempts: number; sends: number;
  sent_at: Date; window_start: Date; verified_at: Date | null;
};

async function loadCode(tx: Tx, tenantId: string, channel: Channel, destination: string): Promise<CodeRow | null> {
  const r = await tx.execute(sql`
    SELECT id, code_hash, expires_at, attempts, sends, sent_at, window_start, verified_at
      FROM client_login_codes
     WHERE tenant_id = ${tenantId}::uuid AND channel = ${channel} AND destination = ${destination}
     FOR UPDATE`);
  const row = firstOf<{ [K in keyof CodeRow]: K extends "expires_at" | "sent_at" | "window_start" | "verified_at" ? string | Date | null : CodeRow[K] }>(r);
  if (!row) return null;
  return {
    ...row,
    expires_at: new Date(row.expires_at ?? 0), sent_at: new Date(row.sent_at ?? 0), window_start: new Date(row.window_start ?? 0),
    verified_at: row.verified_at ? new Date(row.verified_at) : null,
  };
}

/** `code` is null when the destination is no client's: there is nothing to send. */
export type IssueResult = { status: "issued"; code: string | null } | { status: "wait" | "too_many"; waitSec: number };

/** Store a fresh code for the destination (the caller sends it after commit). */
export async function issueCode(
  tx: Tx, tenantId: string, channel: Channel, destination: string, isClient: boolean, now = new Date(),
): Promise<IssueResult> {
  const row = await loadCode(tx, tenantId, channel, destination);
  const may = canSendCode(row ? { sentAt: row.sent_at, windowStart: row.window_start, sends: row.sends } : null, now);
  if (!may.ok) return { status: may.reason, waitSec: may.waitSec };
  const code = isClient ? generateOtpCode() : null;
  const hash = hashOtpCode(code ?? randomUUID());
  const expires = new Date(now.getTime() + CODE_TTL_MS);
  if (!row) {
    const added = await tx.execute(sql`
      INSERT INTO client_login_codes (tenant_id, channel, destination, code_hash, expires_at, sends, sent_at, window_start)
      VALUES (${tenantId}::uuid, ${channel}, ${destination}, ${hash}, ${expires}, 1, ${now}, ${now})
      ON CONFLICT (tenant_id, channel, destination) DO NOTHING
      RETURNING id`);
    // The same number asked twice at the same moment: the other request sends.
    if (!firstOf(added)) return { status: "wait", waitSec: CODE_RESEND_SEC };
  } else {
    await tx.execute(sql`
      UPDATE client_login_codes
         SET code_hash = ${hash}, expires_at = ${expires}, attempts = 0, verified_at = NULL,
             sent_at = ${now},
             sends = ${may.resetWindow ? 1 : row.sends + 1},
             window_start = ${may.resetWindow ? now : row.window_start}
       WHERE id = ${row.id}::uuid`);
  }
  return { status: "issued", code };
}

export type CheckResult = { ok: true } | { ok: false; reason: "missing" | "expired" | "locked" | "wrong"; attemptsLeft?: number };

/**
 * Check a typed code. A right one is marked verified (a family that shares the
 * number then picks who is signing in); a wrong one costs a try.
 */
export async function checkCode(tx: Tx, tenantId: string, channel: Channel, destination: string, code: string, now = new Date()): Promise<CheckResult> {
  const row = await loadCode(tx, tenantId, channel, destination);
  if (!row || !row.code_hash) return { ok: false, reason: "missing" };
  if (row.expires_at.getTime() <= now.getTime()) return { ok: false, reason: "expired" };
  if (row.attempts >= CODE_MAX_ATTEMPTS) return { ok: false, reason: "locked" };
  if (!/^\d{6}$/.test(code) || !otpHashMatches(code, row.code_hash)) {
    await tx.execute(sql`UPDATE client_login_codes SET attempts = attempts + 1 WHERE id = ${row.id}::uuid`);
    return { ok: false, reason: "wrong", attemptsLeft: Math.max(0, CODE_MAX_ATTEMPTS - row.attempts - 1) };
  }
  await tx.execute(sql`UPDATE client_login_codes SET verified_at = ${now} WHERE id = ${row.id}::uuid`);
  return { ok: true };
}

/** Was the code verified in the last 10 minutes (the "who is signing in?" step)? */
export async function recentlyVerified(tx: Tx, tenantId: string, channel: Channel, destination: string, now = new Date()): Promise<boolean> {
  const row = await loadCode(tx, tenantId, channel, destination);
  return !!row?.verified_at && now.getTime() - row.verified_at.getTime() < CODE_TTL_MS && row.expires_at.getTime() > now.getTime() - CODE_TTL_MS;
}

/** A used code can never be used again. */
export async function consumeCode(tx: Tx, tenantId: string, channel: Channel, destination: string): Promise<void> {
  await tx.execute(sql`
    UPDATE client_login_codes SET code_hash = '', verified_at = NULL, expires_at = now()
     WHERE tenant_id = ${tenantId}::uuid AND channel = ${channel} AND destination = ${destination}`);
}

/** Nightly, across firms: codes from before yesterday. Some of those numbers belong to nobody the firm knows. */
export async function purgeOldCodes(tx: Tx): Promise<number> {
  const r = await tx.execute(sql`DELETE FROM client_login_codes WHERE sent_at < now() - interval '1 day'`);
  return r.rowCount ?? 0;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * Send the code. Returns false when nothing could carry it. Outside production,
 * with no SMS / email set up, the code is printed in the server log so the
 * login can be tried locally.
 */
export async function deliverCode(
  tx: Tx,
  args: { tenantId: string; channel: Channel; destination: string; code: string; firmName: string; logoUrl: string | null },
): Promise<boolean> {
  const devLog = () => {
    if (process.env.NODE_ENV !== "production") {
      console.log(`[client-login] code for ${args.channel}:${args.destination} is ${args.code}`);
      return true;
    }
    return false;
  };
  if (args.channel === "sms") {
    const cfg = smsOtpConfig();
    if (!cfg) return devLog();
    try {
      await smsAdapter.send({
        tenantId: args.tenantId,
        templateVersion: { body: { dltTemplateId: cfg.templateId } } as unknown as TemplateVersion,
        tokens: { [cfg.variable]: args.code },
        rendered: { text: "", tokens: {} },
        recipient: `+91${args.destination}`,
        apiKey: cfg.authKey,
        senderId: cfg.senderId,
        idempotencyKey: `client-login:${args.tenantId}:${args.destination}:${Date.now()}`,
      });
      return true;
    } catch (e) {
      console.error("[client-login] SMS failed:", (e as Error)?.message ?? e);
      return devLog();
    }
  }
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#0f172a;">
    ${emailLogoHeaderHtml(args.logoUrl, args.firmName)}
    <p style="margin:0 0 8px;font-size:14px;">Your sign-in code:</p>
    <p style="margin:0 0 16px;font-size:32px;font-weight:700;letter-spacing:8px;font-family:Consolas,Menlo,monospace;">${esc(args.code)}</p>
    <p style="margin:0 0 4px;font-size:13px;color:#334155;">Valid for 10 minutes. Never share it — ${esc(args.firmName)} will never ask you for it.</p>
    <p style="margin:0;font-size:13px;color:#334155;">If you did not try to sign in, ignore this email.</p>
  </div>`;
  try {
    const sender = await resolveEmailSender(tx, args.tenantId).catch(() => ({ source: "resend" }));
    await sendCodeEmail({
      tenantId: args.tenantId,
      tokens: {},
      rendered: {
        subject: `${args.firmName} — your sign-in code`,
        text: `Your sign-in code is ${args.code}. Valid for 10 minutes. Never share it.`,
        tokens: {},
      },
      recipient: args.destination,
      category: "transactional",
      inlineHtml: html,
      idempotencyKey: `client-login:${args.tenantId}:${args.destination}:${Date.now()}`,
    }, sender, args.firmName);
    return true;
  } catch (e) {
    console.error("[client-login] email failed:", (e as Error)?.message ?? e);
    return devLog();
  }
}
