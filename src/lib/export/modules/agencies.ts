/**
 * Export — Agency Master (/dashboard/agencies): what the list shows under its
 * search and filters. The headings and choice words are the import's, so the
 * file can be imported again.
 */
import { sql, type SQL } from "drizzle-orm";
import { canViewAgencies } from "@/lib/agencies/access";
import { AGENCY_LABELS as L, AGENCY_SEGMENTS } from "@/lib/agencies/entry";
import { agencyConditions } from "@/lib/agencies/list-filter";
import { dt } from "../helpers";
import type { ExportColumn, ExportModule } from "../types";

const col = (key: string, label: string, value: SQL, extra: Partial<ExportColumn> = {}): ExportColumn =>
  ({ key, label, group: "Agency", sql: value, default: true, ...extra });

export const agenciesExport: ExportModule = {
  key: "agencies",
  label: "Agencies",
  fileName: "agencies",
  recordId: sql`insurance_agencies.id`,
  canView: canViewAgencies,
  // An agency's contact is not a client's, whose fields the licence can hide.
  piiGated: false,
  from: sql`insurance_agencies`,
  async where(_tx, session, params) {
    return agencyConditions(session.tenantId, params);
  },
  orderBy: sql`insurance_agencies.agency_name ASC, insurance_agencies.id`,
  columns: [
    col("agencyName", L.agencyName, sql`insurance_agencies.agency_name`),
    col("agencyCode", L.agencyCode, sql`insurance_agencies.agency_code`),
    col("insurer", L.insurer, sql`insurance_agencies.insurer`),
    col("segment", L.segment, sql`CASE insurance_agencies.segment ${sql.join(AGENCY_SEGMENTS.map((o) => sql`WHEN ${o.value} THEN ${o.label}::text`), sql` `)} END`),
    col("contactNo", L.contactNo, sql`insurance_agencies.contact_no`, { pii: "phone" }),
    col("email", L.email, sql`insurance_agencies.email`, { pii: "email" }),
    col("status", L.status, sql`CASE WHEN insurance_agencies.is_active THEN 'Active' ELSE 'Inactive' END`),
    col("remarks", L.remarks, sql`insurance_agencies.remarks`),
    { key: "addedOn", label: "Added on", group: "Record", sql: dt(sql`insurance_agencies.created_at`), kind: "datetime" },
  ],
};
