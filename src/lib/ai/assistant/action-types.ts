/**
 * What the assistant may propose, and the shape the user approves. Shared by
 * the server (proposals, the approve API) and the chat's proposal card, so it
 * holds only types and Zod schemas — no database, nothing server-only.
 *
 * Every date-time here is India local time, "yyyy-mm-ddTHH:mm" — the value the
 * form fields use. The approve API turns it into an instant.
 */

import { z } from "zod";

const LocalDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "pick a date and time");
const Id = z.string().uuid();
const Candidate = z.object({ id: Id, name: z.string() });

export const TaskPayload = z.object({
  title: z.string().trim().min(2, "the task needs a title").max(300),
  dueLocal: LocalDateTime,
  priority: z.enum(["low", "normal", "high", "urgent"]),
  assigneeId: Id,
  investorId: Id.nullable(),
  investorName: z.string().nullable(),
  /** The clients the name matched, when it matched more than one. */
  candidates: z.array(Candidate).max(8).optional(),
});
export type TaskPayload = z.infer<typeof TaskPayload>;

export const TasksPayload = z.object({
  /** "{client}" is replaced with each client's name. */
  title: z.string().trim().min(2, "the tasks need a title").max(300),
  dueLocal: LocalDateTime,
  priority: z.enum(["low", "normal", "high", "urgent"]),
  /** rm = each client's RM (you, for a client with none) · user = assigneeId. */
  assign: z.enum(["rm", "user"]),
  assigneeId: Id,
  clients: z.array(z.object({ id: Id, name: z.string(), rmId: Id.nullable() })).min(1, "pick at least one client").max(50),
  /** What the list is ("dormant clients"), for the card's heading. */
  label: z.string().max(120),
  /** How many clients matched before the 50 cap. */
  matched: z.number().int().nonnegative(),
});
export type TasksPayload = z.infer<typeof TasksPayload>;

export const MeetingPayload = z.object({
  investorId: Id,
  investorName: z.string(),
  candidates: z.array(Candidate).max(8).optional(),
  meetingType: z.string().min(1).max(60),
  meetingMode: z.enum(["office", "client_place", "online", "phone"]),
  startLocal: LocalDateTime,
  durationMinutes: z.number().int().min(10).max(480),
  subject: z.string().max(300).optional(),
  /** Book even though the RM has another meeting then (after a clash). */
  force: z.boolean().optional(),
});
export type MeetingPayload = z.infer<typeof MeetingPayload>;

export type ActionKind = "create_task" | "create_tasks" | "schedule_meeting";

export type ActionDraft =
  | { id: string; kind: "create_task"; payload: TaskPayload }
  | { id: string; kind: "create_tasks"; payload: TasksPayload }
  | { id: string; kind: "schedule_meeting"; payload: MeetingPayload };

export const PAYLOAD_BY_KIND = {
  create_task: TaskPayload,
  create_tasks: TasksPayload,
  schedule_meeting: MeetingPayload,
} as const;

export type ActionStatus = "proposed" | "running" | "done" | "failed" | "cancelled";

/** One thing the approval created, or why it could not. */
export type ActionOutcome = { label: string; ok: boolean; id?: string; href?: string; error?: string };

export type ActionResult = {
  outcomes: ActionOutcome[];
  /** A meeting that clashes with the RM's calendar — the card offers "Book anyway". */
  conflicts?: Array<{ subject: string | null; name: string | null; meeting_date: string }>;
};

/** The fenced block the chat message carries for a proposal card. */
export function actionFence(id: string): string {
  return "```aina-action\n" + JSON.stringify({ id }) + "\n```";
}
