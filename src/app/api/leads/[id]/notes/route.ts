import { handleApiError } from "@/lib/api/error-handler";
/**
 * GET  /api/leads/[id]/notes — the lead's notes, newest first (lib/notes).
 * POST /api/leads/[id]/notes
 * Body: { note, activityType?: 'call'|'meeting'|'email'|'whatsapp'|'note'|'other' }
 *
 * Appends a timestamped activity entry to the lead. The latest goes to the top
 * of the followUpNotes field; stage_changed_at + last_contact_at are bumped so
 * the lead doesn't go stale and the missed-follow-up automation doesn't fire.
 *
 * The same entry is mirrored into `activities`, the interaction log that the
 * Activities page, the team scorecards ("calls logged today") and the lead's
 * engagement score read. Before this, a call logged from the lead page counted
 * for the blueprint but for nothing else, and the page offered a second
 * "Log call / visit" button that did the opposite. One button, both stores.
 *
 * PATCH /api/leads/[id]/notes — rewrite an entry that is only in the text log.
 * Body: { at, notes, expectedNotes }. By its author or a firm-wide manager. (A
 * note that is also an activity is saved with PATCH /api/activities/[id].)
 */

import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { withIdempotentMutation } from "@/lib/api/idempotent-mutation";
import { requireSession } from "@/lib/auth/session";
import { assertActiveLicense } from "@/lib/auth/license";
import { leads, eventsOutbox, activities, type ActivityKind } from "@/db/schema";
import { autoAdvance } from "@/lib/blueprints/auto-advance";
import { loadEditableLead, loadViewableLead } from "@/lib/leads/access";
import { loadRecordNotes, withEditState } from "@/lib/notes/record-notes";
import { rewriteLeadNoteBlock, safeNoteText } from "@/lib/notes/lead-note-blocks";
import { can } from "@/lib/auth/rbac";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

const Body = z.object({
  note: z.string().min(1).max(4000),
  activityType: z.enum(["call", "meeting", "email", "whatsapp", "note", "other"]).default("note"),
  nextFollowUpAt: z.string().datetime().optional(),
});

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    const notes = await withTenant(session.tenantId, async (tx) => {
      const lead = await loadViewableLead(tx, session, id);
      if (!lead) return null;
      const list = await loadRecordNotes(tx, session.tenantId, { type: "lead", id }, lead.followUpNotes);
      const canEdit = await loadEditableLead(tx, session, id).then(() => true, () => false);
      return withEditState(tx, session.tenantId, list, {
        userId: session.userId,
        canEditAny: can(session.roles, "dashboard.view.owner", session.permissions),
        lead: { id, userName: session.name ?? null, canEdit },
      });
    });
    if (!notes) return NextResponse.json({ error: "lead not found" }, { status: 404 });
    return NextResponse.json({ notes });
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    await assertActiveLicense(session.tenantId, session.roles);
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });

    const result = await withIdempotentMutation(session, req, parse.data, async (tx) => {
      const lead = await loadEditableLead(tx, session, id);

      const ts = new Date();
      const stamp = ts.toISOString().slice(0, 16).replace("T", " ");
      const prefix = `[${stamp} · ${parse.data.activityType}${
        session.name ? " · " + session.name : ""
      }]`;
      const entry = `${prefix}\n${parse.data.note}`;
      const combined = lead.followUpNotes ? `${entry}\n\n---\n\n${lead.followUpNotes}` : entry;

      const [after] = await tx
        .update(leads)
        .set({
          followUpNotes: combined,
          lastContactAt: ts,
          lastFollowUpAt: ts,
          nextFollowUpAt: parse.data.nextFollowUpAt ? new Date(parse.data.nextFollowUpAt) : lead.nextFollowUpAt,
          updatedAt: ts,
        } as any)
        .where(eq(leads.id, id))
        .returning();

      // Mirror into the interaction log. A meeting is not one of its kinds (a
      // held meeting is a review_meetings row), so it is filed as "other" with
      // the subject saying what it was. A logged call is a conversation that
      // happened — the blueprint treats it as one — so it is "answered". No
      // follow-up date here: the lead's own next_follow_up_at carries that,
      // and the desk would otherwise list the lead twice.
      const ACTIVITY_KIND: Record<string, ActivityKind> = {
        call: "call", meeting: "other", email: "email", whatsapp: "whatsapp", note: "note", other: "other",
      };
      const kind = ACTIVITY_KIND[parse.data.activityType] ?? "note";
      await tx.insert(activities).values({
        tenantId: session.tenantId,
        branchId: session.branchId ?? null,
        subjectType: "lead",
        subjectId: id,
        subjectName: lead.name ?? null,
        subjectPhone: lead.phone ?? null,
        kind,
        direction: kind === "call" ? "outbound" : null,
        status: kind === "call" ? "answered" : null,
        subject: parse.data.activityType === "meeting" ? "Meeting" : null,
        notes: parse.data.note,
        occurredAt: ts,
        ownerUserId: session.userId,
      } as any);

      // Emit lead.updated so record_action "edit" workflow rules can react to a
      // logged activity (e.g. a contacted-lead follow-up cadence).
      await tx.insert(eventsOutbox).values({
        tenantId: session.tenantId,
        kind: "lead.updated",
        entityType: "lead",
        entityId: id,
        before: lead as any,
        after: (after ?? lead) as any,
        meta: { userId: session.userId, source: "note" } as any,
      } as any);

      // ─── Smart blueprint advance — activity logged ────────────────
      // The activity type determines which stage the lead jumps to:
      //   - call    → call_done   (stage 2 of the SOP)
      //   - meeting → meeting_done (stage 8) — RM logged a past meeting
      // Other types (email, whatsapp, note) just refresh the lastContactAt
      // without moving the funnel.
      if (parse.data.activityType === "call") {
        // forwardOnly: a call logged on a lead already at Meeting Done or
        // Proposal Sent must not move it back to Contacted.
        await autoAdvance(tx, session.tenantId, id, "call.logged", {
          remarks: `Auto: call logged on ${formatDate(ts)} — "${parse.data.note.slice(0, 60)}".`,
          forwardOnly: true,
        });
      } else if (parse.data.activityType === "meeting") {
        await autoAdvance(tx, session.tenantId, id, "meeting.completed", {
          remarks: `Auto: past meeting logged — "${parse.data.note.slice(0, 60)}".`,
          forwardOnly: true,
        });
      }

      return { ok: true };
    });
    return NextResponse.json(result);
  } catch (err: any) {
    return handleApiError(err);
  }
}

const EditBody = z.object({
  at: z.string().datetime(),
  notes: z.string().trim().min(1).max(4000),
  expectedNotes: z.string().max(20000),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    await assertActiveLicense(session.tenantId, session.roles);
    const parse = EditBody.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "Write the note (up to 4,000 characters)." }, { status: 400 });
    const d = parse.data;
    const clientMeta = clientMetaFromHeaders(req.headers);
    const isManager = can(session.roles, "dashboard.view.owner", session.permissions);

    const result = await withIdempotentMutation(session, req, d, async (tx) => {
      await loadEditableLead(tx, session, id);
      const [lead] = await tx.select({ log: leads.followUpNotes }).from(leads).where(eq(leads.id, id)).for("update");
      const at = Date.parse(d.at);
      const text = safeNoteText(d.notes);
      const edit = rewriteLeadNoteBlock(lead?.log, (b) => b.at === at && b.body === d.expectedNotes.trim(), text);
      if (!edit) {
        throw Object.assign(new Error("This note changed while you were editing it."), { status: 409 });
      }
      // Nobody rewrites another person's words, except a firm-wide manager.
      if (!isManager && edit.block.author !== session.userId && edit.block.author !== session.name) {
        throw Object.assign(new Error("You can only edit your own notes."), { status: 403 });
      }
      await tx.update(leads).set({ followUpNotes: edit.log, updatedAt: new Date() }).where(eq(leads.id, id));
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "lead.note_edit",
        entityType: "lead",
        entityId: id,
        before: { notes: edit.block.body },
        after: { notes: text },
        meta: { notesRewritten: true, blockAt: new Date(at).toISOString() },
        ...clientMeta,
      });
      return { ok: true };
    });
    return NextResponse.json(result);
  } catch (err: any) {
    return handleApiError(err);
  }
}
