/** Expected inflows — /dashboard/expected-inflows. */

import type { SubjectCatalog } from "../catalog";
import { COMMON_NUMBER_OPS, COMMON_DATE_OPS, COMMON_ENUM_OPS } from "../field-ops";

export const expectedInflowCatalog: SubjectCatalog = {
  subject: "expected_inflow",
  table: "expected_inflows",
  alias: "xin",
  fields: [
    { key: "status", label: "Status", type: "enum", sql: "xin.status", ops: COMMON_ENUM_OPS, enumValues: ["expected", "confirmed", "invested", "partially_invested", "lapsed", "cancelled"] },
    {
      key: "source_type", label: "Source", type: "enum", sql: "xin.source_type", ops: COMMON_ENUM_OPS,
      enumValues: ["fd_maturity", "insurance_maturity", "bonus", "property_sale", "gratuity", "esop", "inheritance", "ppf_epf", "rent", "business_income", "other"],
    },
    { key: "confidence", label: "Confidence", type: "enum", sql: "xin.confidence", ops: COMMON_ENUM_OPS, enumValues: ["high", "medium", "low"] },
    { key: "investor_id", label: "Client", type: "uuid", sql: "xin.investor_id", ops: COMMON_ENUM_OPS },
    { key: "owner_id", label: "Owner", type: "uuid", sql: "xin.owner_id", ops: COMMON_ENUM_OPS },
    { key: "expected_amount", label: "Expected amount (₹)", type: "currency", sql: "xin.expected_amount", ops: COMMON_NUMBER_OPS },
    { key: "expected_on", label: "Expected on", type: "date", sql: "xin.expected_on", ops: COMMON_DATE_OPS },
    { key: "invested_amount", label: "Invested amount (₹)", type: "currency", sql: "xin.invested_amount", ops: COMMON_NUMBER_OPS },
    { key: "invested_at", label: "Invested on", type: "date", sql: "xin.invested_at", ops: COMMON_DATE_OPS },
    { key: "created_at", label: "Added", type: "datetime", sql: "xin.created_at", ops: COMMON_DATE_OPS },
  ],
  relations: {},
};
