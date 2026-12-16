/**
 * Aina CRM Copilot — proposals. The assistant may now PREPARE work: a task, a
 * task for each client in a list, or a review meeting. It never does the work
 * itself. A proposal is pushed onto `ctx.proposals`; the chat route saves it
 * (`ai_actions`, migration 0358) and shows a card where the user checks and
 * edits every field, then approves. Approval runs the CRM's own create APIs as
 * that user (execute.ts), so every permission, notification and audit rule
 * still applies.
 *
 * Every lookup here goes through the user's access (lib/ai/scope.ts): the
 * assistant can only propose work on a client the user may open.
 */

import { randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { can } from "@/lib/auth/rbac";
import { buildAiScope } from "@/lib/ai/scope";
import { needsNomineeSql } from "@/lib/investors/type-rules";
import { ctxSession, type AssistantCtx } from "./ctx";
import type { ActionDraft, MeetingPayload, TaskPayload, TasksPayload } from "./action-types";
import {
  assigneePhrase,
  bulkFilter,
  detectActionIntent,
  localDateTime,
  meetingDuration,
  meetingMode,
  meetingType,
  nameWords,
  parsePriority,
  parseWhen,
  taskTitle,
  type BulkFilter,
} from "./action-parse";

type Client = { id: string; name: string; rmId: string | null };
type Person = { id: string; name: string };

function txOpts(ctx: AssistantCtx) {
  return { userId: ctx.userId, branchId: ctx.branchId ?? undefined, roles: ctx.roles };
}

const mayCreateTasks = (ctx: AssistantCtx) =>
  can(ctx.roles, "task.edit.all", ctx.permissions ?? undefined) || can(ctx.roles, "task.edit.assigned", ctx.permissions ?? undefined);
const mayBookMeetings = (ctx: AssistantCtx) =>
  can(ctx.roles, "review_meeting.manage.all", ctx.permissions ?? undefined) || can(ctx.roles, "review_meeting.manage.assigned", ctx.permissions ?? undefined);

function push(ctx: AssistantCtx, draft: ActionDraft): ActionDraft {
  (ctx.proposals ??= []).push(draft);
  return draft;
}

// ── Lookups ───────────────────────────────────────────────────────────────

/**
 * Clients whose name shares words with the instruction, best match first.
 * `best` is set only when one client matches more of the words than any other;
 * otherwise `candidates` holds the tie for the user to pick from.
 */
export async function findClients(ctx: AssistantCtx, words: string[]): Promise<{ best: Client | null; candidates: Client[] }> {
  if (!words.length) return { best: null, candidates: [] };
  return withTenant(
    ctx.tenantId,
    async (tx) => {
      const sc = await buildAiScope(tx, ctxSession(ctx));
      const arr = sql`ARRAY[${sql.join(words.map((w) => sql`${w}`), sql`, `)}]::text[]`;
      const r = await tx.execute(sql`
        SELECT id, name, rm_id, hits FROM (
          SELECT i.id, i.name, i.rm_id, COALESCE(i.aum, 0)::numeric AS aum,
                 (SELECT count(*) FROM unnest(regexp_split_to_array(lower(i.name), '[^a-z]+')) t WHERE t = ANY(${arr}))::int AS hits,
                 cardinality(array_remove(regexp_split_to_array(lower(i.name), '[^a-z]+'), ''))::int AS parts
            FROM investors i
           WHERE i.tenant_id = ${ctx.tenantId}::uuid AND i.deleted_at IS NULL AND i.merged_into_id IS NULL
             AND i.status NOT IN ('closed', 'exited')
             AND regexp_split_to_array(lower(i.name), '[^a-z]+') && ${arr}
             AND ${sc.inv("i")}
        ) m
        -- Most words matched; then the fullest match ("Ramesh" fits "Ramesh
        -- Patel" better than "Ramesh Kumar Shah"); then the biggest client.
        ORDER BY hits DESC, hits::numeric / GREATEST(parts, 1) DESC, aum DESC
        LIMIT 8`);
      const rows = r.rows as Array<{ id: string; name: string; rm_id: string | null; hits: number }>;
      if (!rows.length) return { best: null, candidates: [] };
      const top = rows[0].hits;
      const tied = rows.filter((x) => x.hits === top).map((x) => ({ id: x.id, name: x.name, rmId: x.rm_id }));
      return { best: tied.length === 1 ? tied[0] : null, candidates: tied };
    },
    txOpts(ctx),
  );
}

/** An active teammate by name (first name is enough when it is unique). */
export async function findTeammate(ctx: AssistantCtx, phrase: string): Promise<Person | null> {
  const words = nameWords(phrase);
  if (!words.length) return null;
  return withTenant(
    ctx.tenantId,
    async (tx) => {
      const arr = sql`ARRAY[${sql.join(words.map((w) => sql`${w}`), sql`, `)}]::text[]`;
      const r = await tx.execute(sql`
        SELECT id, name, hits FROM (
          SELECT id, name,
                 (SELECT count(*) FROM unnest(regexp_split_to_array(lower(name), '[^a-z]+')) t WHERE t = ANY(${arr}))::int AS hits
            FROM users
           WHERE tenant_id = ${ctx.tenantId}::uuid AND status = 'active'
             AND regexp_split_to_array(lower(name), '[^a-z]+') && ${arr}
        ) u
        ORDER BY hits DESC LIMIT 3`);
      const rows = r.rows as Array<{ id: string; name: string; hits: number }>;
      if (!rows.length || (rows[1] && rows[1].hits === rows[0].hits)) return null;
      return { id: rows[0].id, name: rows[0].name };
    },
    txOpts(ctx),
  );
}

async function selfPerson(ctx: AssistantCtx): Promise<Person> {
  return withTenant(
    ctx.tenantId,
    async (tx) => {
      const r = await tx.execute(sql`SELECT name FROM users WHERE id = ${ctx.userId}::uuid AND tenant_id = ${ctx.tenantId}::uuid`);
      return { id: ctx.userId, name: ((r.rows[0] as any)?.name as string) ?? "Me" };
    },
    txOpts(ctx),
  );
}

/** The clients a bulk instruction means, biggest first, at most 50. */
export async function listClientsFor(ctx: AssistantCtx, f: BulkFilter): Promise<{ clients: Client[]; matched: number; label: string }> {
  return withTenant(
    ctx.tenantId,
    async (tx) => {
      const sc = await buildAiScope(tx, ctxSession(ctx));
      const conds: SQL[] = [
        sql`tenant_id = ${ctx.tenantId}::uuid`,
        sql`deleted_at IS NULL`,
        sql`merged_into_id IS NULL`,
        sql`status NOT IN ('closed', 'exited')`,
        sc.inv("investors"),
      ];
      const label: string[] = [];
      if (f.segment) { conds.push(sql`segment_tag = ${f.segment}`); label.push(f.segment); }
      if (f.dormant) {
        conds.push(sql`(last_transaction_at IS NULL OR last_transaction_at < now() - make_interval(days => (SELECT dormancy_window_days FROM tenants WHERE id = ${ctx.tenantId}::uuid)))`);
        label.push("dormant");
      }
      if (f.kycPending) { conds.push(sql`kyc_status NOT IN ('verified','validated','registered')`); label.push("KYC-pending"); }
      if (f.noNominee) { conds.push(needsNomineeSql("")); label.push("no-nominee"); }
      const where = sql.join(conds, sql` AND `);
      const limit = Math.min(f.top ?? 50, 50);
      const [rows, count] = await Promise.all([
        tx.execute(sql`SELECT id, name, rm_id FROM investors WHERE ${where} ORDER BY COALESCE(aum, 0)::numeric DESC, name LIMIT ${limit}`),
        tx.execute(sql`SELECT count(*)::int AS n FROM investors WHERE ${where}`),
      ]);
      const matched = Number((count.rows[0] as any)?.n ?? 0);
      const what = `${label.join(" ")} clients`.replace(/^ /, "").trim() || "clients";
      return {
        clients: (rows.rows as any[]).map((x) => ({ id: x.id, name: x.name, rmId: x.rm_id ?? null })),
        matched: f.top != null ? Math.min(matched, f.top) : matched,
        label: f.top != null ? `top ${f.top} ${what} by AUM` : what,
      };
    },
    txOpts(ctx),
  );
}

// ── Proposals ─────────────────────────────────────────────────────────────

type ProposalReply = { text: string; draft: ActionDraft | null };

const NO_TASKS = "Your role can't create tasks, so I can't prepare one for you. Ask your admin if you need it.";
const NO_MEETINGS = "Your role can't book meetings, so I can't prepare one for you. Ask your admin if you need it.";

export async function proposeTask(
  ctx: AssistantCtx,
  a: { clientWords?: string[]; clientName?: string | null; title?: string | null; dueLocal: string; priority: TaskPayload["priority"]; assigneePhrase?: string | null; text: string },
): Promise<ProposalReply> {
  if (!mayCreateTasks(ctx)) return { text: NO_TASKS, draft: null };
  const words = a.clientWords ?? (a.clientName ? nameWords(a.clientName) : []);
  const found = await findClients(ctx, words);
  const named = a.assigneePhrase ? await findTeammate(ctx, a.assigneePhrase) : null;
  const assignee = named ?? (await selfPerson(ctx));
  const client = found.best;
  const payload: TaskPayload = {
    title: (a.title?.trim() || taskTitle(a.text, client?.name ?? null)).slice(0, 300),
    dueLocal: a.dueLocal,
    priority: a.priority,
    assigneeId: assignee.id,
    investorId: client?.id ?? null,
    investorName: client?.name ?? null,
    ...(found.candidates.length > 1 ? { candidates: found.candidates.map(({ id, name }) => ({ id, name })) } : {}),
  };
  const draft = push(ctx, { id: randomUUID(), kind: "create_task", payload });
  const lines = [
    found.candidates.length > 1
      ? `More than one client matches that name — pick the right one on the card, then press **Create task**.`
      : client
        ? `Here's the task for **${client.name}**. Check it, change anything you like, then press **Create task**.`
        : `Here's the task. Check it, then press **Create task**. _(Pick a client on the card if it is about one.)_`,
  ];
  if (a.assigneePhrase && !named) lines.push(`_I couldn't find "${a.assigneePhrase}" in your team, so it is assigned to you — change it on the card._`);
  return { text: lines.join("\n\n"), draft };
}

export async function proposeTasks(
  ctx: AssistantCtx,
  a: { filter: BulkFilter; title?: string | null; dueLocal: string; priority: TasksPayload["priority"]; text: string },
): Promise<ProposalReply> {
  if (!mayCreateTasks(ctx)) return { text: NO_TASKS, draft: null };
  const list = await listClientsFor(ctx, a.filter);
  if (!list.clients.length) return { text: `No ${list.label} in your book, so there's nothing to create.`, draft: null };
  const me = await selfPerson(ctx);
  const base = a.title?.trim() || taskTitle(a.text, "{client}");
  const payload: TasksPayload = {
    title: base.includes("{client}") ? base : `${base} — {client}`,
    dueLocal: a.dueLocal,
    priority: a.priority,
    // An RM's own book goes to them; a manager's list goes to each client's RM.
    assign: "rm",
    assigneeId: me.id,
    clients: list.clients,
    label: list.label,
    matched: list.matched,
  };
  const draft = push(ctx, { id: randomUUID(), kind: "create_tasks", payload });
  const more = list.matched > list.clients.length ? ` (the first ${list.clients.length} of ${list.matched}, biggest first)` : "";
  return {
    text: `**${list.clients.length} ${list.label}**${more}. One task each — untick anyone to leave out, then press **Create tasks**.`,
    draft,
  };
}

export async function proposeMeeting(
  ctx: AssistantCtx,
  a: { clientWords?: string[]; clientName?: string | null; startLocal: string; meetingType: string; meetingMode: MeetingPayload["meetingMode"]; durationMinutes: number; subject?: string | null },
): Promise<ProposalReply> {
  if (!mayBookMeetings(ctx)) return { text: NO_MEETINGS, draft: null };
  const words = a.clientWords ?? (a.clientName ? nameWords(a.clientName) : []);
  const found = await findClients(ctx, words);
  const client = found.best ?? found.candidates[0] ?? null;
  if (!client) {
    return {
      text: words.length
        ? `I couldn't find a client of yours called "${words.join(" ")}". Try the full name, e.g. *"schedule a review with Ramesh Patel tomorrow at 4 pm"*.`
        : `Who is the meeting with? Try e.g. *"schedule a review with Ramesh Patel tomorrow at 4 pm"*.`,
      draft: null,
    };
  }
  const payload: MeetingPayload = {
    investorId: client.id,
    investorName: client.name,
    ...(found.candidates.length > 1 ? { candidates: found.candidates.map(({ id, name }) => ({ id, name })) } : {}),
    meetingType: a.meetingType,
    meetingMode: a.meetingMode,
    startLocal: a.startLocal,
    durationMinutes: a.durationMinutes,
    ...(a.subject ? { subject: a.subject.slice(0, 300) } : {}),
  };
  const draft = push(ctx, { id: randomUUID(), kind: "schedule_meeting", payload });
  return {
    text:
      found.candidates.length > 1
        ? `More than one client matches that name — pick the right one on the card, then press **Book meeting**.`
        : `Here's the meeting with **${client.name}**. Check the time and mode, then press **Book meeting**.`,
    draft,
  };
}

/**
 * The local engine's way in: read an instruction and prepare its proposal.
 * Returns null when the text is not an instruction (a question, a report…).
 */
export async function proposeFromText(ctx: AssistantCtx, question: string, now: Date = new Date()): Promise<ProposalReply | null> {
  // Only a caller that shows proposal cards (the chat) collects them.
  if (!ctx.proposals) return null;
  const intent = detectActionIntent(question);
  if (!intent) return null;
  const when = parseWhen(question, now);
  const assignee = assigneePhrase(question);
  const exclude = assignee ? nameWords(assignee) : [];

  if (intent === "meeting") {
    return proposeMeeting(ctx, {
      clientWords: nameWords(question, exclude),
      startLocal: localDateTime(when, { addDays: 1, time: "11:00" }, now),
      meetingType: meetingType(question),
      meetingMode: meetingMode(question),
      durationMinutes: meetingDuration(question),
    });
  }

  const due = localDateTime(when, { addDays: when.time ? 0 : 1, time: "10:00" }, now);
  const bulk = bulkFilter(question);
  if (bulk) return proposeTasks(ctx, { filter: bulk, dueLocal: due, priority: parsePriority(question), text: question });
  return proposeTask(ctx, {
    clientWords: nameWords(question, exclude),
    dueLocal: due,
    priority: parsePriority(question),
    assigneePhrase: assignee,
    text: question,
  });
}

// ── The same, for the LLM (tools the model calls with typed arguments) ─────

const DATE = { type: "string", description: "Day in yyyy-mm-dd (India). Omit when the user named none." };
const TIME = { type: "string", description: "Time in 24h HH:mm (India). Omit when the user named none." };

function llmLocal(date: unknown, time: unknown, fallback: { addDays: number; time: string }): string {
  const d = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
  const t = typeof time === "string" && /^\d{2}:\d{2}$/.test(time) ? time : null;
  return localDateTime({ date: d, time: t }, fallback);
}

const priorityOf = (p: unknown): TaskPayload["priority"] => (p === "low" || p === "high" || p === "urgent" ? p : "normal");

const UNAVAILABLE = { prepared: false, message_for_user: "Preparing tasks and meetings works in the AI Assistant chat." };

export const ACTION_TOOLS = [
  {
    name: "propose_task",
    label: "Preparing the task",
    description:
      "PREPARE (never create) one task for the user to approve — e.g. 'remind me to call Ramesh tomorrow at 11', 'create a follow-up task for Priya Shah'. The user sees a card, edits it and presses Create task. Do not say the task was created.",
    input_schema: {
      type: "object",
      properties: {
        client_name: { type: "string", description: "The client the task is about, as the user named them. Omit if none." },
        title: { type: "string", description: "Short task title, e.g. 'Call Ramesh Patel about SIP renewal'." },
        due_date: DATE,
        due_time: TIME,
        priority: { type: "string", enum: ["low", "normal", "high", "urgent"] },
        assignee_name: { type: "string", description: "Teammate to assign it to, if the user said so. Omit for the user themselves." },
      },
      additionalProperties: false,
    },
    run: async (ctx: AssistantCtx, a: any) => {
      if (!ctx.proposals) return UNAVAILABLE;
      const r = await proposeTask(ctx, {
        clientName: a?.client_name ?? null,
        title: a?.title ?? null,
        dueLocal: llmLocal(a?.due_date, a?.due_time, { addDays: a?.due_time ? 0 : 1, time: "10:00" }),
        priority: priorityOf(a?.priority),
        assigneePhrase: a?.assignee_name ?? null,
        text: String(a?.title ?? ""),
      });
      return { prepared: !!r.draft, message_for_user: r.text };
    },
  },
  {
    name: "propose_tasks_for_clients",
    label: "Preparing the tasks",
    description:
      "PREPARE (never create) one task for EACH client in a list — e.g. 'create a call task for all dormant clients', 'follow-up for my top 10 clients', 'tasks for KYC-pending HNI clients'. At most 50 clients. The user unticks anyone and presses Create tasks.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Title for each task; '{client}' is replaced with the client's name. E.g. 'Call {client} — reactivation'." },
        dormant: { type: "boolean" },
        kyc_pending: { type: "boolean" },
        no_nominee: { type: "boolean" },
        segment: { type: "string", enum: ["HNI", "Affluent", "Retail", "NRI", "Corporate"] },
        top: { type: "number", description: "Only the top N clients by AUM (max 50)." },
        due_date: DATE,
        due_time: TIME,
        priority: { type: "string", enum: ["low", "normal", "high", "urgent"] },
      },
      additionalProperties: false,
    },
    run: async (ctx: AssistantCtx, a: any) => {
      if (!ctx.proposals) return UNAVAILABLE;
      const filter: BulkFilter = {
        ...(a?.dormant ? { dormant: true } : {}),
        ...(a?.kyc_pending ? { kycPending: true } : {}),
        ...(a?.no_nominee ? { noNominee: true } : {}),
        ...(a?.segment ? { segment: String(a.segment) } : {}),
        ...(Number(a?.top) > 0 ? { top: Math.min(Math.trunc(Number(a.top)), 50) } : {}),
      };
      if (!Object.keys(filter).length) return { prepared: false, message_for_user: "Say which clients — e.g. dormant, KYC-pending, no nominee, a segment, or the top N by AUM." };
      const r = await proposeTasks(ctx, {
        filter,
        title: a?.title ?? null,
        dueLocal: llmLocal(a?.due_date, a?.due_time, { addDays: a?.due_time ? 0 : 1, time: "10:00" }),
        priority: priorityOf(a?.priority),
        text: String(a?.title ?? ""),
      });
      return { prepared: !!r.draft, message_for_user: r.text };
    },
  },
  {
    name: "propose_meeting",
    label: "Preparing the meeting",
    description:
      "PREPARE (never book) a review meeting with one client for the user to approve — e.g. 'schedule a portfolio review with Ramesh Patel on Friday at 4 pm'. The user checks the card and presses Book meeting.",
    input_schema: {
      type: "object",
      properties: {
        client_name: { type: "string", description: "The client, as the user named them." },
        date: DATE,
        time: TIME,
        meeting_type: { type: "string", enum: ["portfolio_review", "goal_review", "family_review", "service_discussion", "complaint_discussion", "new_investment_discussion", "follow_up_call", "follow_up_visit", "discovery_call", "other"] },
        mode: { type: "string", enum: ["office", "client_place", "online", "phone"] },
        duration_minutes: { type: "number" },
        subject: { type: "string" },
      },
      required: ["client_name"],
      additionalProperties: false,
    },
    run: async (ctx: AssistantCtx, a: any) => {
      if (!ctx.proposals) return UNAVAILABLE;
      const mode = ["office", "client_place", "online", "phone"].includes(a?.mode) ? a.mode : "office";
      const r = await proposeMeeting(ctx, {
        clientName: String(a?.client_name ?? ""),
        startLocal: llmLocal(a?.date, a?.time, { addDays: 1, time: "11:00" }),
        meetingType: typeof a?.meeting_type === "string" ? a.meeting_type : "portfolio_review",
        meetingMode: mode,
        durationMinutes: Math.min(Math.max(Math.trunc(Number(a?.duration_minutes) || 30), 10), 480),
        subject: a?.subject ?? null,
      });
      return { prepared: !!r.draft, message_for_user: r.text };
    },
  },
];
