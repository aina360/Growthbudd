/**
 * The feedback email that follows a logged call or visit (Shah Financial's
 * request, 2026-12-25; firm switch `visitFeedbackEmail`).
 *
 * The email is the CRM's own "Feedback / NPS Survey" template with the client's
 * personal link, sent through dispatch() — so an opted-out client gets nothing
 * and every attempt is on their record. One a day per client: a second call the
 * same day does not ask again.
 */

import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { dispatch } from "@/lib/comms/pipeline";
import { installEmailStarters } from "@/lib/templates/install-client-emails";

export const VISIT_FEEDBACK_FLAG = "visitFeedbackEmail";
const TEMPLATE = "feedback_nps";

/** Outcomes that mean nobody was reached — nothing to ask about. */
export const CONTACT_FAILED = new Set(["no_answer", "busy", "failed", "left_voicemail", "no_show"]);

/** A call or visit with a client that actually happened. A note, a message or a lead's call is not one. */
export function asksForFeedback(a: { subjectType: string; kind: string; status?: string | null }): boolean {
  return a.subjectType === "investor" && (a.kind === "call" || a.kind === "visit") && !CONTACT_FAILED.has(String(a.status ?? ""));
}

/** Never throws: the call is already logged, and an email that did not go is no reason to say otherwise. */
export async function sendVisitFeedbackEmail(input: {
  tenantId: string;
  investorId: string;
  activityId: string;
  /** Who logged it — the email goes from their mailbox when one is connected. */
  userId: string;
}): Promise<void> {
  const { tenantId, investorId, activityId, userId } = input;
  try {
    await withTenant(tenantId, async (tx) => {
      // Two calls logged at once must not both find "none sent today".
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"visit-feedback:" + investorId}))`);
      const client = (await tx.execute(sql`
        SELECT email FROM investors
         WHERE id = ${investorId}::uuid AND tenant_id = ${tenantId}::uuid
           AND deleted_at IS NULL AND date_of_demise IS NULL`)).rows[0] as { email: string | null } | undefined;
      const email = client?.email?.trim();
      if (!email) return;
      const today = await tx.execute(sql`
        SELECT 1 FROM communications
         WHERE tenant_id = ${tenantId}::uuid AND investor_id = ${investorId}::uuid
           AND channel = 'email' AND template_key = ${TEMPLATE}
           AND status <> 'failed' AND status NOT LIKE 'skipped%'
           AND (queued_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
         LIMIT 1`);
      if (today.rows.length) return;

      // A template the firm has made or edited is left as it is.
      await installEmailStarters(tx, tenantId, [TEMPLATE], userId);
      await dispatch(tx, {
        tenantId,
        channel: "email",
        templateKey: TEMPLATE,
        recipient: email,
        variables: {},
        category: "utility",
        investorId,
        actorUserId: userId,
        idempotencyKey: `visit-feedback:${activityId}`,
      });
    });
  } catch (e) {
    console.warn("[activities] feedback email not sent:", (e as Error)?.message);
  }
}
