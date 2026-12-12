/** Scheme master — /dashboard/schemes. */

import type { SubjectCatalog } from "../catalog";
import { COMMON_STRING_OPS, COMMON_DATE_OPS, COMMON_ENUM_OPS } from "../field-ops";

// scheme_master rows are per firm (tenant_id NOT NULL); the host page scopes
// the tenant, and the AMC name is looked up in the same firm's amc_master.
// Plan and coarse category are left out on purpose: the page shows them
// INFERRED from the name / AMFI category (lib/schemes/classify) where the
// stored column is blank, and has its own quick filters for both.
export const schemeCatalog: SubjectCatalog = {
  subject: "scheme",
  table: "scheme_master",
  alias: "sch",
  fields: [
    { key: "scheme_name", label: "Scheme name", type: "string", sql: "sch.scheme_name", ops: COMMON_STRING_OPS },
    { key: "scheme_code", label: "Scheme code", type: "string", sql: "sch.scheme_code", ops: COMMON_STRING_OPS },
    { key: "amc_name", label: "AMC", type: "string", sql: "(SELECT am.name FROM amc_master am WHERE am.tenant_id = sch.tenant_id AND am.code = sch.amc_code LIMIT 1)", ops: COMMON_STRING_OPS },
    { key: "category", label: "AMFI category", type: "string", sql: "sch.category", ops: COMMON_STRING_OPS },
    { key: "sub_category", label: "Sub-category", type: "string", sql: "sch.sub_category", ops: COMMON_STRING_OPS },
    { key: "option", label: "Option", type: "enum", sql: "sch.option", ops: COMMON_ENUM_OPS, enumValues: ["growth", "idcw_payout", "idcw_reinvest"] },
    { key: "risk_category", label: "Risk", type: "enum", sql: "sch.risk_category", ops: COMMON_ENUM_OPS, enumValues: ["very_low", "low", "moderate", "high", "very_high"] },
    { key: "exit_load", label: "Exit load", type: "string", sql: "sch.exit_load", ops: COMMON_STRING_OPS },
    { key: "is_shortlisted", label: "Shortlisted", type: "boolean", sql: "COALESCE(sch.is_shortlisted, false)", ops: ["is_true", "is_false"] },
    { key: "is_active", label: "Active", type: "boolean", sql: "sch.is_active", ops: ["is_true", "is_false"] },
    { key: "is_closed", label: "Closed", type: "boolean", sql: "COALESCE(sch.is_closed, false)", ops: ["is_true", "is_false"] },
    { key: "ic_verdict", label: "IC verdict", type: "enum", sql: "(sch.evaluation->>'verdict')", ops: COMMON_ENUM_OPS, enumValues: ["pass", "watch", "reject"] },
    { key: "shortlisted_at", label: "Shortlisted on", type: "datetime", sql: "sch.shortlisted_at", ops: COMMON_DATE_OPS },
    { key: "created_at", label: "Added", type: "datetime", sql: "sch.created_at", ops: COMMON_DATE_OPS },
  ],
  relations: {},
};
