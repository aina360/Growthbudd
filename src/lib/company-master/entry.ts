/**
 * Company Master's fields and rules — pure, shared by the forms, the APIs and
 * the pages. Nothing here reads the database.
 */

import { z } from "zod";
import { isRealDate } from "@/lib/visitors/entry";

export const COMPANY_TYPES = [
  { value: "insurance", label: "Insurance Company", plural: "Insurance Companies" },
  { value: "bank", label: "Bank", plural: "Banks" },
  { value: "amc", label: "Mutual Fund (AMC)", plural: "Mutual Funds" },
  { value: "other", label: "Other Company", plural: "Other Companies" },
] as const;

export type CompanyType = (typeof COMPANY_TYPES)[number]["value"];

export const companyTypeLabel = (v: string): string => COMPANY_TYPES.find((t) => t.value === v)?.label ?? v;

export const isCompanyType = (v: unknown): v is CompanyType => COMPANY_TYPES.some((t) => t.value === v);

export const COMPANY_STATUSES = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
] as const;

export const LIMITS = { line: 200, mobile: 20, text: 2000, note: 4000 } as const;

/** Departments offered as suggestions; any other can be typed. */
export const DEPARTMENT_SUGGESTIONS = [
  "Sales", "Relationship Management", "Operations", "Claims", "Underwriting", "Service", "Marketing", "Compliance", "Credit", "Accounts",
];

/** Blank → null; a value that is not text is left for the schema to refuse. */
const blankToNull = (tidy: (s: string) => string) => (v: unknown) =>
  v === undefined ? null : typeof v === "string" ? tidy(v) || null : v;

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const manyLines = (s: string) => s.replace(/\r\n?/g, "\n").trim();

const line = (label: string, max: number = LIMITS.line) =>
  z.preprocess(blankToNull(oneLine), z.string().max(max, `${label} is too long.`).nullable());

const text = (label: string) =>
  z.preprocess(blankToNull(manyLines), z.string().max(LIMITS.text, `${label} is too long (${LIMITS.text} characters at most).`).nullable());

const requiredName = (label: string) =>
  z.preprocess(
    (v) => (typeof v === "string" ? oneLine(v) : ""),
    z.string().min(2, `${label} is required.`).max(LIMITS.line, `${label} is too long.`),
  );

const email = z.preprocess(
  blankToNull((s) => s.trim().toLowerCase()),
  z.string().email("Email is not a valid address.").max(LIMITS.line).nullable(),
);

const day = (label: string) =>
  z.preprocess(
    blankToNull((s) => s.trim()),
    z.string().refine(isRealDate, `${label} is not a valid date.`).nullable(),
  );

/** A typed web address → an http(s) link; anything else (javascript:, junk) is refused. */
export function webAddress(value: string): string | null {
  const s = value.trim();
  if (!s) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    return (u.protocol === "https:" || u.protocol === "http:") && u.hostname.includes(".") ? u.toString() : null;
  } catch {
    return null;
  }
}

const website = z.preprocess(
  blankToNull((s) => (s.trim() ? webAddress(s) ?? "invalid" : "")),
  z.string().refine((s) => s !== "invalid", "Website is not a valid web address.").nullable(),
);

export const CompanyBody = z.object({
  companyType: z.enum(["insurance", "bank", "amc", "other"], { message: "Choose the type of company." }),
  name: requiredName("Company name"),
  status: z.enum(["active", "inactive"]).default("active"),
  ourCode: line("Our code"),
  associatedSince: day("Associated since"),
  phone: line("Phone", LIMITS.mobile),
  email,
  website,
  address: text("Address"),
  city: line("City"),
  remarks: text("Remarks"),
});

export type CompanyInput = z.output<typeof CompanyBody>;

const personShape = {
  name: requiredName("Employee name"),
  designation: line("Designation"),
  mobile: line("Mobile number", LIMITS.mobile),
  email,
  branch: line("Branch"),
  department: line("Department"),
  joinedOn: day("At this company since"),
};

export const PersonBody = z.object({
  companyId: z.string().uuid("Choose the company."),
  ...personShape,
});

/** Editing a person never changes their company: that is a move, which keeps the history. */
export const PersonEditBody = z.object(personShape);

export type PersonInput = z.output<typeof PersonBody>;

/** How many employees one save may add. */
export const MAX_PEOPLE_AT_ONCE = 50;

const peopleList = z.array(PersonEditBody).max(MAX_PEOPLE_AT_ONCE, `Add at most ${MAX_PEOPLE_AT_ONCE} employees at a time.`);

/** Several employees of one company, saved together. */
export const PeopleBody = z.object({
  companyId: z.string().uuid("Choose the company."),
  people: peopleList.min(1, "Enter at least one employee."),
});

/** A new company with the people who work there. */
export const CompanyWithPeopleBody = CompanyBody.extend({ people: peopleList.default([]) });

/** The first thing wrong, naming the employee's block when it is one of several. */
export function firstProblem(error: { issues: Array<{ path: PropertyKey[]; message: string }> }, shown?: number[]): string {
  const issue = error.issues[0];
  if (!issue) return "Check the form.";
  return issue.path[0] === "people" && typeof issue.path[1] === "number"
    ? `Employee ${shown?.[issue.path[1]] ?? issue.path[1] + 1}: ${issue.message}`
    : issue.message;
}
export type PersonEdit = z.output<typeof PersonEditBody>;

export const MoveBody = z.object({
  companyId: z.string().uuid("Choose the new company."),
  movedOn: z.preprocess(
    (v) => (typeof v === "string" ? v.trim() : ""),
    z.string().refine(isRealDate, "Enter the date of the change."),
  ),
  designation: line("Designation"),
  mobile: line("Mobile number", LIMITS.mobile),
  email,
  branch: line("Branch"),
  department: line("Department"),
});

export type MoveInput = z.output<typeof MoveBody>;

export const NoteBody = z.object({
  body: z.preprocess(
    (v) => (typeof v === "string" ? manyLines(v) : ""),
    z.string().min(1, "Write the note first.").max(LIMITS.note, "The note is too long."),
  ),
});

/** The last ten digits, to tell the same number written two ways. */
export const mobileKey = (v: string | null | undefined): string => (v ?? "").replace(/\D/g, "").slice(-10);

/** "Raj Shah (HDFC Mutual Fund)" — how a meeting or a task names the person. */
export const personLabel = (name: string, company: string): string => `${name} (${company})`.slice(0, 200);
