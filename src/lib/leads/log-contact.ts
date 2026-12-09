/**
 * A call, visit or message logged against a LEAD does what logging it from the
 * lead's own notes does (api/leads/[id]/notes): the lead's follow-up and
 * contact dates move, workflow rules hear `lead.updated`, and a call that
 * reached them moves a new lead on to Contacted.
 *
 * Without this, a lead called from the Calls log or the mobile app (POST
 * /api/activities, SIM call sync) stayed "not contacted" on the RM's desk and
 * in lead scoring.
 *
 * Dates only move FORWARD (a call logged late never pulls them back), and a
 * call that did not connect is a follow-up attempt, not contact.
 */

import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { eventsOutbox, leads } from "@/db/schema";
import { autoAdvance } from "@/lib/blueprints/auto-advance";
import { formatDate } from "@/lib/format";

/** Call / visit outcomes that mean nobody was reached. */
export const CONTACT_FAILED = new Set(["no_answer", "busy", "failed", "left_voicemail", "no_show"]);

export async function recordLeadContact(
  tx: Tx,
  args: {
    tenantId: string;
    leadId: string;
    userId: string;
    /** activities.kind */
    kind: string;
    /** activities.status (a call outcome), if any. */
    status?: string | null;
    at: Date;
    nextFollowUpAt?: Date | null;
    source: string;
  }
): Promise<void> {
  if (args.kind === "note") return; // a note is not contact
  const reached = !CONTACT_FAILED.has(String(args.status ?? ""));
  const [before] = await tx
    .select()
    .from(leads)
    .where(and(eq(leads.id, args.leadId), eq(leads.tenantId, args.tenantId)))
    .limit(1);
  if (!before) return;
  const at = args.at.toISOString();
  const [after] = await tx
    .update(leads)
    .set({
      lastFollowUpAt: sql`GREATEST(${leads.lastFollowUpAt}, ${at}::timestamptz)`,
      ...(reached ? { lastContactAt: sql`GREATEST(${leads.lastContactAt}, ${at}::timestamptz)` } : {}),
      ...(args.nextFollowUpAt ? { nextFollowUpAt: args.nextFollowUpAt } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(leads.id, args.leadId), eq(leads.tenantId, args.tenantId)))
    .returning();

  await tx.insert(eventsOutbox).values({
    tenantId: args.tenantId,
    kind: "lead.updated",
    entityType: "lead",
    entityId: args.leadId,
    before: before,
    after: (after ?? before),
    meta: { userId: args.userId, source: args.source },
  });

  // A call that reached them is the SOP's "call done" (New → Contacted);
  // forwardOnly so a lead further along is never moved back.
  if (args.kind === "call" && reached) {
    await autoAdvance(tx, args.tenantId, args.leadId, "call.logged", {
      remarks: `Auto: call logged on ${formatDate(args.at)}.`,
      forwardOnly: true,
    });
  }
}
