import { handleApiError } from "@/lib/api/error-handler";
/**
 * GET  /api/ai/actions/[id] — a proposal the assistant prepared, for its card
 *   (plus the teammates a task may be given to).
 * POST /api/ai/actions/[id] — { decision: "approve" | "cancel", payload? }.
 *   Approve carries out the (edited) proposal through the CRM's own create
 *   APIs as this user (lib/ai/assistant/execute.ts).
 *
 * Only the person who asked for a proposal may see or decide it. An approval
 * may change the fields but never widen them: the client stays one the
 * assistant matched, a bulk list can only lose clients.
 */

import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can, requireAny } from "@/lib/auth/rbac";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { PAYLOAD_BY_KIND, type ActionKind, type ActionResult, type MeetingPayload, type TaskPayload, type TasksPayload } from "@/lib/ai/assistant/action-types";
import { executeMeeting, executeTask, executeTasks } from "@/lib/ai/assistant/execute";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Row = { id: string; kind: ActionKind; status: string; payload: any; result: ActionResult | null; error: string | null; decided_at: string | null };

async function load(tx: any, tenantId: string, userId: string, id: string): Promise<Row | null> {
  const r = await tx.execute(sql`
    SELECT id, kind, status, payload, result, error, decided_at FROM ai_actions
     WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid AND user_id = ${userId}::uuid`);
  return (r.rows[0] as Row) ?? null;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "not found" }, { status: 404 });
    const session = await requireSession();
    const data = await withTenant(session.tenantId, async (tx) => {
      const row = await load(tx, session.tenantId, session.userId, id);
      if (!row) return null;
      let team: Array<{ id: string; name: string }> = [];
      if (row.kind !== "schedule_meeting") {
        // The people POST /api/tasks lets this user assign to: anyone with
        // task.edit.all, otherwise their own branch (and themselves).
        const all = can(session.roles, "task.edit.all", session.permissions);
        const r = await tx.execute(sql`
          SELECT id, name FROM users
           WHERE tenant_id = ${session.tenantId}::uuid AND status = 'active'
             AND (${all}::boolean OR id = ${session.userId}::uuid
                  OR (${session.branchId ?? null}::uuid IS NOT NULL AND branch_id = ${session.branchId ?? null}::uuid))
           ORDER BY (id = ${session.userId}::uuid) DESC, name
           LIMIT 300`);
        team = r.rows as any;
      }
      return { id: row.id, kind: row.kind, status: row.status, payload: row.payload, result: row.result, error: row.error, team, me: session.userId };
    });
    if (!data) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const Body = z.object({ decision: z.enum(["approve", "cancel"]), payload: z.unknown().optional() });

/** The approved payload, limited to what was proposed. Throws a 400 with the reason. */
function approvedPayload(kind: ActionKind, proposed: any, edited: unknown): TaskPayload | TasksPayload | MeetingPayload {
  const parsed = PAYLOAD_BY_KIND[kind].safeParse(edited ?? proposed);
  if (!parsed.success) throw Object.assign(new Error(parsed.error.issues[0]?.message ?? "Check the details"), { status: 400 });
  const p: any = parsed.data;
  const allowedClients = new Set<string>([proposed.investorId, ...(proposed.candidates ?? []).map((c: any) => c.id)].filter(Boolean));
  if (kind === "create_task") {
    if (p.investorId && !allowedClients.has(p.investorId)) throw Object.assign(new Error("Pick one of the clients on the card"), { status: 400 });
    p.investorName = p.investorId ? ([...(proposed.candidates ?? []), { id: proposed.investorId, name: proposed.investorName }].find((c: any) => c.id === p.investorId)?.name ?? null) : null;
  } else if (kind === "schedule_meeting") {
    if (!allowedClients.has(p.investorId)) throw Object.assign(new Error("Pick one of the clients on the card"), { status: 400 });
    p.investorName = [...(proposed.candidates ?? []), { id: proposed.investorId, name: proposed.investorName }].find((c: any) => c.id === p.investorId)?.name ?? p.investorName;
  } else {
    // A bulk list can only lose clients; names and RMs are the ones proposed.
    const byId = new Map<string, any>((proposed.clients ?? []).map((c: any) => [c.id, c]));
    if (p.clients.some((c: any) => !byId.has(c.id))) throw Object.assign(new Error("A client on the list was not in the proposal"), { status: 400 });
    p.clients = p.clients.map((c: any) => byId.get(c.id));
    p.label = proposed.label;
    p.matched = proposed.matched;
  }
  return p;
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "not found" }, { status: 404 });
    const session = await requireSession();
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });
    const meta = clientMetaFromHeaders(req.headers);

    if (parse.data.decision === "cancel") {
      const done = await withTenant(session.tenantId, async (tx) => {
        const r = await tx.execute(sql`
          UPDATE ai_actions SET status = 'cancelled', decided_at = now()
           WHERE id = ${id}::uuid AND tenant_id = ${session.tenantId}::uuid AND user_id = ${session.userId}::uuid
             AND status IN ('proposed', 'failed')
          RETURNING kind`);
        const kind = (r.rows[0] as any)?.kind;
        if (kind) await recordAudit(tx, { tenantId: session.tenantId, actorUserId: session.userId, action: "ai.action.cancel", entityType: "ai_action", entityId: id, after: { kind } as any, ...meta });
        return !!kind;
      });
      if (!done) return NextResponse.json({ error: "This is no longer waiting for you" }, { status: 409 });
      return NextResponse.json({ status: "cancelled" });
    }

    // Approve: validate, then claim the row so a double click runs it once.
    const claimed = await withTenant(session.tenantId, async (tx) => {
      const row = await load(tx, session.tenantId, session.userId, id);
      if (!row) throw Object.assign(new Error("not found"), { status: 404 });
      // The same capability the create API checks again when it runs.
      if (row.kind === "schedule_meeting") requireAny(session.roles, ["review_meeting.manage.all", "review_meeting.manage.assigned"], session.permissions);
      else requireAny(session.roles, ["task.edit.all", "task.edit.assigned"], session.permissions);
      const payload = approvedPayload(row.kind, row.payload, parse.data.payload);
      const r = await tx.execute(sql`
        UPDATE ai_actions SET status = 'running', payload = ${JSON.stringify(payload)}::jsonb, decided_at = now(), error = NULL
         WHERE id = ${id}::uuid AND tenant_id = ${session.tenantId}::uuid AND user_id = ${session.userId}::uuid
           AND (status IN ('proposed', 'failed') OR (status = 'running' AND decided_at < now() - interval '5 minutes'))
        RETURNING id`);
      return r.rows.length ? { kind: row.kind, payload } : null;
    });
    if (!claimed) return NextResponse.json({ error: "This has already been done" }, { status: 409 });

    let result: ActionResult;
    try {
      result =
        claimed.kind === "create_task" ? await executeTask(req, id, claimed.payload as TaskPayload)
        : claimed.kind === "create_tasks" ? await executeTasks(req, id, claimed.payload as TasksPayload, session.userId)
        : await executeMeeting(req, claimed.payload as MeetingPayload);
    } catch (e: any) {
      result = { outcomes: [{ label: "", ok: false, error: String(e?.message ?? "Something went wrong").slice(0, 300) }] };
    }
    const created = result.outcomes.filter((o) => o.ok).length;
    const failed = result.outcomes.length - created;
    // Anything created makes it done (the card lists what could not be);
    // nothing created leaves it open to fix and approve again.
    const status = created > 0 ? "done" : "failed";
    const error = created > 0 ? null : (result.outcomes.find((o) => o.error)?.error ?? "Nothing was created");

    await withTenant(session.tenantId, async (tx) => {
      await tx.execute(sql`
        UPDATE ai_actions SET status = ${status}, result = ${JSON.stringify(result)}::jsonb, error = ${error}
         WHERE id = ${id}::uuid AND tenant_id = ${session.tenantId}::uuid`);
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "ai.action.approve",
        entityType: "ai_action",
        entityId: id,
        after: { kind: claimed.kind, created, failed } as any,
        ...meta,
      });
    });
    return NextResponse.json({ status, result, error });
  } catch (err) {
    return handleApiError(err);
  }
}
