/**
 * Agency Master — the Excel / CSV import. Columns are specs/agencies.ts. A row is
 * held to the same rules as the New agency form (lib/agencies/entry.ts), and is
 * refused when the master, or an earlier row of the file, already has it.
 */
import { eq } from "drizzle-orm";
import { insuranceAgencies } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { AGENCY_SEGMENTS, AGENCY_STATUSES, AgencyBody, duplicateReason, type AgencyInput } from "@/lib/agencies/entry";
import type { ImportModule, Problem } from "./run";
import { agenciesSpec } from "./specs/agencies";
import { parseEnum } from "./values";

type Known = { agencyName: string; agencyCode: string | null; insurer: string | null };
type Prep = { known: Known[] };

/** Other words for a type of company, as older exports and people write them.
 *  "Life" and "General" already match the stored values. */
const OTHER_TYPE_WORDS = [
  { value: "both", label: "Life & General" },
  { value: "fixed_deposits", label: "Fixed Deposit" },
  { value: "fixed_deposits", label: "FD" },
];

const EXAMPLE_NAMES = new Set(agenciesSpec.examples.map((e) => e.agencyName.toLowerCase()));

export const agenciesImport: ImportModule<Prep, AgencyInput> = {
  spec: agenciesSpec,

  authorize(session) {
    requireCap(session.roles, "insurance.write", session.permissions);
  },

  async prepare(tx, session) {
    const known = await tx
      .select({ agencyName: insuranceAgencies.agencyName, agencyCode: insuranceAgencies.agencyCode, insurer: insuranceAgencies.insurer })
      .from(insuranceAgencies)
      .where(eq(insuranceAgencies.tenantId, session.tenantId));
    return { known };
  },

  parse(row, prep) {
    if (EXAMPLE_NAMES.has(row.get("agencyName").trim().toLowerCase())) {
      row.fail("agencyName", "This is an example row from the sample file — delete it");
      return null;
    }
    const choice = (key: "segment" | "status", options: typeof AGENCY_SEGMENTS) => {
      const raw = row.get(key);
      if (!raw) return null;
      const p = parseEnum(raw, options);
      if (p.ok) return p.value;
      if (key === "segment") {
        const also = parseEnum(raw, OTHER_TYPE_WORDS);
        if (also.ok) return also.value;
      }
      row.fail(key, p.error);
      return null;
    };
    const segment = choice("segment", AGENCY_SEGMENTS);
    const status = choice("status", AGENCY_STATUSES);
    const parsed = AgencyBody.safeParse({
      agencyName: row.get("agencyName"),
      agencyCode: row.get("agencyCode"),
      insurer: row.get("insurer"),
      segment,
      contactNo: row.get("contactNo"),
      email: row.get("email"),
      isActive: status !== "inactive",
      remarks: row.get("remarks"),
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) row.fail(String(issue.path[0]), issue.message);
      return null;
    }
    const why = duplicateReason(parsed.data, prep.known);
    if (why) row.fail("agencyName", why);
    if (row.failed) return null;
    prep.known.push(parsed.data);
    return parsed.data;
  },

  async commit(tx: Tx, session: SessionUser, items) {
    const failed: Problem[] = [];
    let saved = 0;
    for (const { n, item } of items) {
      try {
        await tx.transaction(async (sp) => {
          await sp.insert(insuranceAgencies).values({ ...item, tenantId: session.tenantId, createdBy: session.userId });
        });
        saved++;
      } catch (e) {
        failed.push({ row: n, column: "—", message: `Could not be saved: ${(e as Error).message?.slice(0, 160) ?? "database error"}` });
      }
    }
    return { saved, failed };
  },
};
