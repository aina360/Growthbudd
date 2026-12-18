/**
 * Carrying out an approved proposal (the approve API, /api/ai/actions/[id]).
 *
 * It calls the CRM's own create handlers — POST /api/tasks and POST
 * /api/review-meetings — in the same request, so the session is the user who
 * pressed approve and every rule those forms obey still applies: permissions,
 * the client's visibility, branch limits, the licence, notifications, the
 * audit trail, the meeting's clash check and reminder task. Nothing here
 * writes a task or meeting itself.
 *
 * A bulk task proposal sends one request per client, each with its own
 * idempotency key, so an approval that is retried never creates a task twice.
 */

import { NextRequest } from "next/server";
import { POST as createTaskRoute } from "@/app/api/tasks/route";
import { POST as createMeetingRoute } from "@/app/api/review-meetings/route";
import { istToIso } from "./action-parse";
import type { ActionOutcome, ActionResult, MeetingPayload, TaskPayload, TasksPayload } from "./action-types";

type Handler = (req: NextRequest) => Promise<Response>;

async function call(outer: Request, handler: Handler, path: string, body: unknown, key?: string): Promise<{ ok: boolean; status: number; json: any }> {
  const headers = new Headers({ "content-type": "application/json" });
  for (const h of ["cookie", "user-agent", "x-forwarded-for", "x-real-ip"]) {
    const v = outer.headers.get(h);
    if (v) headers.set(h, v);
  }
  if (key) headers.set("idempotency-key", key);
  const req = new NextRequest(new URL(path, outer.url), { method: "POST", headers, body: JSON.stringify(body) });
  const res = await handler(req);
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

const errorOf = (r: { status: number; json: any }) =>
  String(r.json?.error ?? (r.status === 403 ? "You don't have permission for this" : `Couldn't save (${r.status})`)).slice(0, 300);

/** Per-item key: the proposal's id and the item's place in it. */
const itemKey = (actionId: string, i: number) => `ai${actionId.replace(/-/g, "")}${i}`;

export async function executeTask(outer: Request, actionId: string, p: TaskPayload): Promise<ActionResult> {
  const r = await call(
    outer,
    createTaskRoute,
    "/api/tasks",
    {
      title: p.title,
      type: "follow_up",
      priority: p.priority,
      assigneeId: p.assigneeId,
      dueAt: istToIso(p.dueLocal),
      ...(p.investorId ? { relatedInvestorId: p.investorId } : {}),
    },
    itemKey(actionId, 0),
  );
  const outcome: ActionOutcome = r.ok
    ? { label: p.title, ok: true, id: r.json?.id, href: r.json?.id ? `/dashboard/tasks?focus=${r.json.id}` : "/dashboard/tasks" }
    : { label: p.title, ok: false, error: errorOf(r) };
  return { outcomes: [outcome] };
}

export async function executeTasks(outer: Request, actionId: string, p: TasksPayload, userId: string): Promise<ActionResult> {
  const outcomes: ActionOutcome[] = [];
  for (let i = 0; i < p.clients.length; i++) {
    const c = p.clients[i];
    const title = p.title.replaceAll("{client}", c.name).slice(0, 300);
    const assigneeId = p.assign === "rm" ? (c.rmId ?? userId) : p.assigneeId;
    const r = await call(
      outer,
      createTaskRoute,
      "/api/tasks",
      { title, type: "follow_up", priority: p.priority, assigneeId, dueAt: istToIso(p.dueLocal), relatedInvestorId: c.id },
      // Keyed by client, not by position: unticking someone must not shift
      // another client onto an earlier attempt's key.
      `ai${actionId.replace(/-/g, "")}${c.id.replace(/-/g, "")}`,
    );
    outcomes.push(
      r.ok
        ? { label: c.name, ok: true, id: r.json?.id, href: r.json?.id ? `/dashboard/tasks?focus=${r.json.id}` : undefined }
        : { label: c.name, ok: false, error: errorOf(r) },
    );
  }
  return { outcomes };
}

/** Postgres text ("2026-12-17 10:30:00+00") → ISO, which every browser parses. */
function isoInstant(v: unknown): string {
  const d = new Date(String(v).replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

export async function executeMeeting(outer: Request, p: MeetingPayload): Promise<ActionResult> {
  const r = await call(outer, createMeetingRoute, "/api/review-meetings", {
    investorId: p.investorId,
    meetingType: p.meetingType,
    meetingMode: p.meetingMode,
    meetingDate: istToIso(p.startLocal),
    durationMinutes: p.durationMinutes,
    ...(p.subject ? { subject: p.subject } : {}),
    ...(p.force ? { force: true } : {}),
  });
  if (r.status === 409 && r.json?.error === "rm_conflict") {
    return {
      outcomes: [{ label: p.investorName, ok: false, error: "The RM already has a meeting at that time." }],
      conflicts: (r.json.conflicts ?? []).slice(0, 5).map((c: any) => ({ subject: c.subject ?? null, name: c.name ?? null, meeting_date: isoInstant(c.meeting_date) })),
    };
  }
  return {
    outcomes: [
      r.ok
        ? { label: p.investorName, ok: true, id: r.json?.id, href: r.json?.id ? `/dashboard/review-meetings/${r.json.id}` : "/dashboard/review-meetings" }
        : { label: p.investorName, ok: false, error: errorOf(r) },
    ],
  };
}
