/** Reconciliation exceptions — /dashboard/reconciliation. */

import type { SubjectCatalog } from "../catalog";
import { COMMON_NUMBER_OPS, COMMON_STRING_OPS, COMMON_DATE_OPS, COMMON_ENUM_OPS } from "../field-ops";

export const reconciliationExceptionCatalog: SubjectCatalog = {
  subject: "reconciliation_exception",
  table: "reconciliation_exceptions",
  alias: "rex",
  fields: [
    { key: "status", label: "Status", type: "enum", sql: "rex.status", ops: COMMON_ENUM_OPS, enumValues: ["open", "investigating", "resolved", "ignored"] },
    { key: "severity", label: "Severity", type: "enum", sql: "rex.severity", ops: COMMON_ENUM_OPS, enumValues: ["high", "medium", "low"] },
    { key: "exception_type", label: "Type", type: "enum", sql: "rex.exception_type", ops: COMMON_ENUM_OPS, enumValues: ["unit_mismatch", "missing_in_crm", "missing_in_feed", "value_drift"] },
    { key: "investor_id", label: "Client", type: "uuid", sql: "rex.investor_id", ops: COMMON_ENUM_OPS },
    { key: "scheme_name", label: "Scheme", type: "string", sql: "rex.scheme_name", ops: COMMON_STRING_OPS },
    { key: "scheme_code", label: "Scheme code", type: "string", sql: "rex.scheme_code", ops: COMMON_STRING_OPS },
    { key: "folio_number", label: "Folio", type: "string", sql: "rex.folio_number", ops: COMMON_STRING_OPS },
    { key: "crm_units", label: "CRM units", type: "number", sql: "rex.crm_units", ops: COMMON_NUMBER_OPS },
    { key: "feed_units", label: "Feed units", type: "number", sql: "rex.feed_units", ops: COMMON_NUMBER_OPS },
    { key: "delta_units", label: "Δ units", type: "number", sql: "rex.delta_units", ops: COMMON_NUMBER_OPS },
    { key: "delta_value", label: "Δ value (₹)", type: "currency", sql: "rex.delta_value", ops: COMMON_NUMBER_OPS },
    { key: "abs_delta_value", label: "|Δ value| (₹)", type: "currency", sql: "ABS(rex.delta_value)", ops: COMMON_NUMBER_OPS },
    { key: "detected_at", label: "Detected", type: "datetime", sql: "rex.detected_at", ops: COMMON_DATE_OPS },
    { key: "last_seen_at", label: "Last seen", type: "datetime", sql: "rex.last_seen_at", ops: COMMON_DATE_OPS },
    { key: "resolved_at", label: "Resolved", type: "datetime", sql: "rex.resolved_at", ops: COMMON_DATE_OPS },
  ],
  relations: {},
};
