/**
 * A one-time code must reach the client even when the mailbox it is sent
 * from is broken (Investment Options, 2026-12-07: "Couldn't send the code"
 * on the risk-profile form while the RM's Zoho mailbox connection was
 * failing). Send through the resolved sender first — the RM's mailbox, the
 * firm's, or Resend — and, when that mailbox (SMTP) fails, once more through
 * the platform sender under the firm's name, with replies still going to the
 * mailbox. Used only for verification codes, where a late or missing email
 * blocks the client.
 */

import { emailAdapter } from "./adapters/resend";

type SendArgs = Parameters<typeof emailAdapter.send>[0];
type Sender = { smtp?: unknown; apiKey?: string; fromEmail?: string; fromName?: string; replyTo?: string; source?: string };

export async function sendCodeEmail(
  args: Omit<SendArgs, "smtp" | "apiKey" | "fromOverride" | "fromNameOverride" | "replyTo">,
  sender: Sender,
  firmName: string,
): Promise<{ via: "sender" | "platform" }> {
  const primary = {
    ...args,
    smtp: sender.smtp,
    apiKey: sender.apiKey,
    fromOverride: sender.fromEmail || undefined,
    fromNameOverride: sender.fromName || firmName,
    replyTo: sender.replyTo || undefined,
  } as SendArgs;
  try {
    await emailAdapter.send(primary);
    return { via: "sender" };
  } catch (e) {
    // Only a mailbox (SMTP) send has a platform fallback; a failing platform
    // sender has nothing left to try.
    if (!sender.smtp) throw e;
    console.error("[send-with-fallback] mailbox send failed, using the platform sender:", String((e as Error)?.message ?? e));
    await emailAdapter.send({
      ...args,
      fromNameOverride: firmName,
      replyTo: sender.replyTo || sender.fromEmail || undefined,
      idempotencyKey: args.idempotencyKey ? `${args.idempotencyKey}:fallback` : undefined,
    } as SendArgs);
    return { via: "platform" };
  }
}
