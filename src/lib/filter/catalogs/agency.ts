/** Agency Master — /dashboard/agencies. */

import type { SubjectCatalog } from "../catalog";
import { COMMON_STRING_OPS, COMMON_DATE_OPS, COMMON_ENUM_OPS } from "../field-ops";

// insurance_agencies rows are per firm; the host page scopes the tenant.
export const agencyCatalog: SubjectCatalog = {
  subject: "agency",
  table: "insurance_agencies",
  alias: "agc",
  fields: [
    { key: "agency_name", label: "Agency name", type: "string", sql: "agc.agency_name", ops: COMMON_STRING_OPS },
    { key: "agency_code", label: "Agency code", type: "string", sql: "agc.agency_code", ops: COMMON_STRING_OPS },
    { key: "insurer", label: "Insurance company", type: "string", sql: "agc.insurer", ops: COMMON_STRING_OPS },
    { key: "segment", label: "Type of Company", type: "enum", sql: "agc.segment", ops: COMMON_ENUM_OPS, enumValues: ["life", "general", "fixed_deposits", "both"] },
    { key: "contact_no", label: "Contact no", type: "string", sql: "agc.contact_no", ops: COMMON_STRING_OPS },
    { key: "email", label: "Email ID", type: "string", sql: "agc.email", ops: COMMON_STRING_OPS },
    { key: "is_active", label: "Active", type: "boolean", sql: "agc.is_active", ops: ["is_true", "is_false"] },
    { key: "remarks", label: "Remarks", type: "string", sql: "agc.remarks", ops: COMMON_STRING_OPS },
    { key: "created_at", label: "Added", type: "datetime", sql: "agc.created_at", ops: COMMON_DATE_OPS },
  ],
  relations: {},
};
