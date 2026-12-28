/**
 * Agency Master — the fields, choices and rules. Plain module: the form, the
 * APIs and the Excel import all read it.
 */
import { z } from "zod";

/** The "Type of Company". "both" is kept for agencies already marked so (from
 *  old policies or an import); the form offers it only to those. */
export const AGENCY_SEGMENTS = [
  { value: "life", label: "Life Insurance" },
  { value: "general", label: "GIC" },
  { value: "fixed_deposits", label: "Fixed Deposits" },
  { value: "both", label: "Life Insurance & GIC" },
];

export const AGENCY_STATUSES = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];

export const AGENCY_LABELS = {
  agencyName: "Agency Name",
  agencyCode: "Agency Code",
  insurer: "Insurance Company",
  segment: "Type of Company",
  contactNo: "Contact No",
  email: "Email ID",
  status: "Status",
  remarks: "Remarks",
};

export const segmentLabel = (v: string | null | undefined) => AGENCY_SEGMENTS.find((s) => s.value === v)?.label ?? null;

const blankToNull = (v: unknown) => (typeof v === "string" ? v.trim() || null : v ?? null);
const optional = (max: number) => z.preprocess(blankToNull, z.string().max(max, `At most ${max} characters`).nullable());

export const AgencyBody = z.object({
  agencyName: z.string().trim().min(1, "Agency name is required").max(150, "At most 150 characters"),
  agencyCode: optional(60),
  insurer: optional(150),
  segment: z.preprocess(blankToNull, z.enum(["life", "general", "fixed_deposits", "both"]).nullable()),
  contactNo: z.preprocess(
    blankToNull,
    z.string().regex(/^[0-9+\-() ]{6,20}$/, "Contact no: 6 to 20 digits; spaces, + - and brackets are fine").nullable(),
  ),
  email: z.preprocess(blankToNull, z.string().max(200).email("Not a valid email address").nullable()),
  isActive: z.boolean().default(true),
  remarks: optional(1000),
});

export type AgencyInput = z.infer<typeof AgencyBody>;

type Keyed = { agencyName: string; agencyCode?: string | null; insurer?: string | null };
const low = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

/**
 * Why `a` cannot be added beside `others`, or null. One code belongs to one
 * agency per insurance company; without a code, the name does the same job.
 */
export function duplicateReason(a: Keyed, others: Keyed[]): string | null {
  for (const o of others) {
    if (low(o.insurer) !== low(a.insurer)) continue;
    if (low(a.agencyCode) && low(o.agencyCode) === low(a.agencyCode)) {
      return `Agency code ${a.agencyCode} is already in the Agency Master (${o.agencyName})`;
    }
    if (low(o.agencyName) === low(a.agencyName) && low(o.agencyCode) === low(a.agencyCode)) {
      return `${a.agencyName} is already in the Agency Master`;
    }
  }
  return null;
}
