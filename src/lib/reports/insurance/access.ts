/**
 * Who may open which insurance report. A report is open to everyone who has
 * Insurance Reports until the owner keeps it to named people; the owner always
 * opens every one. It only narrows: a report still needs its own permission,
 * and the rows still follow each person's client access.
 */

import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { INSURANCE_REPORTS } from "./specs";

/** Reports with a page of their own, beside the ones in specs.ts. */
export const REPORT_PAGES = [
  { key: "targets", title: "Targets", group: "Business" },
  { key: "weekly-meeting", title: "Weekly meeting", group: "Business" },
  { key: "renewal-calendar", title: "Renewal calendar", group: "Service" },
] as const;

/** Downloading and printing the insurance reports. */
export const EXPORT_KEY = "export";

/** Report → the people it is kept to. A report that is not here is open to all. */
export type ReportAccess = ReadonlyMap<string, readonly string[]>;

export async function loadReportAccess(tx: any, tenantId: string): Promise<ReportAccess> {
  const rows = (await tx.execute(sql`SELECT report_key, user_ids::text[] AS user_ids FROM insurance_report_access WHERE tenant_id = ${tenantId}::uuid`)).rows as Array<{ report_key: string; user_ids: string[] }>;
  return new Map(rows.map((r) => [r.report_key, r.user_ids]));
}

export const inReportAccess = (s: Pick<SessionUser, "roles" | "userId">, access: ReportAccess, key: string): boolean =>
  s.roles.includes("owner") || (access.get(key)?.includes(s.userId) ?? true);

export const isAccessKey = (key: string) => key === EXPORT_KEY || Object.hasOwn(INSURANCE_REPORTS, key) || REPORT_PAGES.some((p) => p.key === key);
