/**
 * Plan Fit Meeting records — Aina's own sales meetings with MFD firms (not tenant data).
 *
 * The questionnaire page (src/app/super-admin/plan-fit/plan-fit.html) saves one JSON
 * document per meeting under an id it generates ("m" + time + random, base 36). This
 * module is the one place that decides what such a document may contain, so the API
 * stores only a bounded, typed shape and never whatever a caller posts.
 */
import { z } from "zod";

/** The id the page generates: "m" + Date.now() + 4 random base-36 characters. */
export const MEETING_ID = /^m[0-9a-z]{6,40}$/;

/** A saved meeting is a few KB; 256 KB leaves room for long notes and every area answered. */
export const MAX_MEETING_BYTES = 256 * 1024;

const text = (max: number) => z.string().max(max);
const dateText = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]);

export const MeetingDoc = z.object({
  v: z.number().int().optional(),
  firm: z.string().trim().min(1, "Enter the firm name").max(200),
  person: text(200).optional().default(""),
  date: dateText.optional().default(""),
  /** Answers keyed by question id: text, numbers, a choice index or a list of indexes. */
  ans: z.record(z.string().max(60), z.unknown()),
  /** Service-area answers: { [areaKey]: { status, items } }. */
  svc: z.record(z.string().max(60), z.unknown()).optional().default({}),
  /** "Explained the two plans" style ticks. */
  ack: z.record(z.string().max(60), z.boolean()).optional().default({}),
  next: dateText.optional().default(""),
  /** The firm's choice: 0 DIY, 1 Growth Partner, 2 decide later. */
  plan: z.number().int().min(0).max(2).nullable().optional().default(null),
  notes: text(10_000).optional().default(""),
  verdict: text(200).optional().default(""),
  score: z.number().finite().optional(),
  mind: text(100).optional().default(""),
  at: z.number().finite().optional(),
});
export type MeetingDoc = z.infer<typeof MeetingDoc>;

/** Parse a posted meeting; returns the stored shape or the first problem in plain words. */
export function parseMeeting(raw: unknown): { ok: true; doc: MeetingDoc } | { ok: false; error: string } {
  let size = 0;
  try {
    size = JSON.stringify(raw ?? null).length;
  } catch {
    return { ok: false, error: "The meeting could not be read." };
  }
  if (size > MAX_MEETING_BYTES) return { ok: false, error: "The meeting is too large to save." };
  const r = MeetingDoc.safeParse(raw);
  if (!r.success) return { ok: false, error: r.error.issues[0]?.message ?? "The meeting could not be read." };
  return { ok: true, doc: r.data };
}
