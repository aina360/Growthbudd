/**
 * Team Trainings — fields, words and rules. Pure: shared by the forms, the
 * APIs, the pages and the export. Nothing here reads the database.
 */

import { z } from "zod";
import { fromIstInput } from "@/lib/dates/ist-input";

type Option = { value: string; label: string };

export const TRAINING_CATEGORIES = [
  { value: "regulatory", label: "Regulatory & compliance" },
  { value: "product", label: "Product" },
  { value: "sales", label: "Sales & client service" },
  { value: "operations", label: "Operations" },
  { value: "certification", label: "NISM / CPE" },
  { value: "technology", label: "Software & tools" },
  { value: "soft_skills", label: "Soft skills" },
  { value: "other", label: "Other" },
] as const;

export const TRAINING_MODES = [
  { value: "in_person", label: "In person" },
  { value: "online", label: "Online" },
  { value: "self_study", label: "Self-study" },
] as const;

export const TRAINING_STATUSES = [
  { value: "planned", label: "Planned" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
] as const;

export const ATTENDANCE = [
  { value: "invited", label: "Not marked" },
  { value: "attended", label: "Attended" },
  { value: "absent", label: "Absent" },
] as const;

export const REPEATS = [
  { value: "1", label: "Every month" },
  { value: "3", label: "Every 3 months" },
  { value: "6", label: "Every 6 months" },
  { value: "12", label: "Every year" },
  { value: "24", label: "Every 2 years" },
  { value: "36", label: "Every 3 years" },
] as const;

export type TrainingCategory = (typeof TRAINING_CATEGORIES)[number]["value"];
export type TrainingMode = (typeof TRAINING_MODES)[number]["value"];
export type TrainingStatus = (typeof TRAINING_STATUSES)[number]["value"];
export type Attendance = (typeof ATTENDANCE)[number]["value"];

export const LIMITS = { line: 200, text: 2000, people: 500 } as const;

/** A planned training is asked about again this many days before it is due. */
export const REPEAT_WARN_DAYS = 30;

const labelOf = (list: readonly Option[], v: string | null | undefined): string => list.find((o) => o.value === v)?.label ?? v ?? "";
export const categoryLabel = (v: string | null | undefined) => labelOf(TRAINING_CATEGORIES, v);
export const modeLabel = (v: string | null | undefined) => labelOf(TRAINING_MODES, v);
export const statusLabel = (v: string | null | undefined) => labelOf(TRAINING_STATUSES, v);
export const attendanceLabel = (v: string | null | undefined) => labelOf(ATTENDANCE, v);
export const repeatLabel = (months: number | null | undefined): string | null =>
  months ? REPEATS.find((r) => r.value === String(months))?.label ?? `Every ${months} months` : null;

export const statusTone = (v: string): "info" | "success" | "neutral" => (v === "completed" ? "success" : v === "planned" ? "info" : "neutral");
export const attendanceTone = (v: string): "success" | "danger" | "neutral" => (v === "attended" ? "success" : v === "absent" ? "danger" : "neutral");

/** 90 → "1.5 hours"; 45 → "45 min". */
export function durationText(minutes: number | null | undefined): string | null {
  if (!minutes || minutes <= 0) return null;
  if (minutes < 60) return `${minutes} min`;
  const h = Math.round((minutes / 60) * 100) / 100;
  return `${h} ${h === 1 ? "hour" : "hours"}`;
}

/** A link typed in "Place or link" that may be opened; anything else is an address. */
export function joiningLink(venue: string | null | undefined): string | null {
  const s = (venue ?? "").trim();
  if (!/^https?:\/\/\S+$/i.test(s)) return null;
  try { return new URL(s).toString(); } catch { return null; }
}

/* ── Forms ─────────────────────────────────────────────────────────────── */

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const manyLines = (s: string) => s.replace(/\r\n?/g, "\n").trim();
/** Blank → null; a value that is not text is left for the schema to refuse. */
const blankToNull = (tidy: (s: string) => string) => (v: unknown) => (v === undefined ? null : typeof v === "string" ? tidy(v) || null : v);

const line = (label: string, max: number = LIMITS.line) =>
  z.preprocess(blankToNull(oneLine), z.string().max(max, `${label} is too long.`).nullable());

const optionalNumber = (label: string, min: number, max: number, message: string) =>
  z.preprocess(
    (v) => (v === undefined || v === null || (typeof v === "string" && !v.trim()) ? null : typeof v === "string" ? Number(v.trim()) : v),
    z.number({ message: `${label} must be a number.` }).min(min, message).max(max, message).nullable(),
  );

const values = <T extends readonly Option[]>(list: T) => list.map((o) => o.value) as unknown as [T[number]["value"], ...T[number]["value"][]];

const uuidList = z
  .array(z.string().uuid("Choose people from the list."), { message: "Choose who the training is for." })
  .max(LIMITS.people, `At most ${LIMITS.people} people in one training.`)
  .transform((ids) => [...new Set(ids)]);

export const TrainingBody = z.object({
  title: z.preprocess(
    (v) => (typeof v === "string" ? oneLine(v) : ""),
    z.string().min(2, "Enter what the training is about.").max(LIMITS.line, "The title is too long."),
  ),
  category: z.enum(values(TRAINING_CATEGORIES), { message: "Choose the type of training." }),
  mode: z.enum(values(TRAINING_MODES), { message: "Choose how it is held." }),
  /** `yyyy-mm-ddTHH:mm`, India time. */
  startsAt: z
    .preprocess((v) => (typeof v === "string" ? v : ""), z.string().refine((s) => /^(19|20)\d{2}-/.test(s) && fromIstInput(s) !== null, "Choose the date and time."))
    .transform((s) => fromIstInput(s)!),
  durationHours: optionalNumber("Duration", 0.05, 1000, "Duration must be between a few minutes and 1,000 hours."),
  trainer: line("Trainer"),
  organisation: line("Organisation"),
  venue: line("Place or link", 500),
  isMandatory: z.boolean().default(false),
  repeatMonths: optionalNumber("Repeat", 1, 60, "Choose how often it repeats.").refine((n) => n === null || Number.isInteger(n), "Choose how often it repeats."),
  notes: z.preprocess(blankToNull(manyLines), z.string().max(LIMITS.text, `Notes are too long (${LIMITS.text} characters at most).`).nullable()),
  attendeeIds: uuidList.refine((ids) => ids.length > 0, "Choose who the training is for."),
});
export type TrainingInput = z.output<typeof TrainingBody>;

export const NewTrainingBody = TrainingBody.extend({
  /** A training already held, everyone listed present: saved as completed. */
  allAttended: z.boolean().default(false),
  previousId: z.preprocess((v) => v || null, z.string().uuid().nullable()),
});
export type NewTrainingInput = z.output<typeof NewTrainingBody>;

export const AttendanceBody = z.object({
  rows: z
    .array(
      z.object({
        userId: z.string().uuid(),
        attendance: z.enum(values(ATTENDANCE), { message: "Choose attended or absent." }),
        score: optionalNumber("Score", 0, 100, "A score is between 0 and 100."),
        certificateNo: line("Certificate number", 100),
        remarks: line("Remarks", 500),
      }),
    )
    .min(1, "Nothing to save.")
    .max(LIMITS.people),
});
export type AttendanceInput = z.output<typeof AttendanceBody>;

export const StatusBody = z.object({ status: z.enum(["planned", "cancelled"], { message: "Unknown status." }) });

/* ── The list's filters ────────────────────────────────────────────────── */

/** The headline tiles; each opens the list on exactly the rows it counts. */
export const TRAINING_VIEWS = [
  { value: "upcoming", label: "Upcoming" },
  { value: "unmarked", label: "Attendance not marked" },
  { value: "done", label: "Done this year" },
  { value: "due", label: "Repeat due" },
] as const;
export type TrainingView = (typeof TRAINING_VIEWS)[number]["value"];
export const isTrainingView = (v: unknown): v is TrainingView => TRAINING_VIEWS.some((x) => x.value === v);

export const PAGE_SIZE = 50;
