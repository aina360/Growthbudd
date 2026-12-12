/** Financial plans — /dashboard/financial-plans. */

import type { SubjectCatalog } from "../catalog";
import { COMMON_NUMBER_OPS, COMMON_STRING_OPS, COMMON_DATE_OPS, COMMON_ENUM_OPS } from "../field-ops";

/** Σ `value` over a jsonb array column (assets / liabilities). */
const jsonbSum = (col: string) =>
  `(SELECT COALESCE(SUM(CASE WHEN jsonb_typeof(fpl_x->'value') = 'number' THEN (fpl_x->>'value')::numeric END), 0)
     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(fpl.${col}) = 'array' THEN fpl.${col} ELSE '[]'::jsonb END) fpl_x)`;

export const financialPlanCatalog: SubjectCatalog = {
  subject: "financial_plan",
  table: "financial_plans",
  alias: "fpl",
  fields: [
    { key: "plan_number", label: "Reference no.", type: "string", sql: "fpl.plan_number", ops: COMMON_STRING_OPS },
    {
      key: "status",
      label: "Status",
      type: "enum",
      sql: "fpl.status",
      ops: COMMON_ENUM_OPS,
      enumValues: ["draft", "finalized"],
    },
    {
      key: "subject_kind",
      label: "Client or lead",
      type: "enum",
      sql: "(CASE WHEN fpl.investor_id IS NOT NULL THEN 'client' ELSE 'lead' END)",
      ops: COMMON_ENUM_OPS,
      enumValues: ["client", "lead"],
    },
    { key: "investor_id", label: "Client", type: "uuid", sql: "fpl.investor_id", ops: COMMON_ENUM_OPS },
    { key: "owner_id", label: "Prepared by", type: "uuid", sql: "fpl.prepared_by_user_id", ops: COMMON_ENUM_OPS },
    { key: "risk_profile", label: "Risk profile", type: "string", sql: "fpl.risk_profile", ops: COMMON_STRING_OPS },
    { key: "client_age", label: "Client age", type: "integer", sql: "fpl.client_age", ops: COMMON_NUMBER_OPS },
    { key: "monthly_income", label: "Monthly income (₹)", type: "currency", sql: "fpl.monthly_income", ops: COMMON_NUMBER_OPS },
    { key: "monthly_expenses", label: "Monthly expenses (₹)", type: "currency", sql: "fpl.monthly_expenses", ops: COMMON_NUMBER_OPS },
    {
      key: "monthly_surplus",
      label: "Monthly surplus (₹)",
      type: "currency",
      sql: "(COALESCE(fpl.monthly_income, 0) - COALESCE(fpl.monthly_expenses, 0))",
      ops: COMMON_NUMBER_OPS,
    },
    { key: "savings_rate", label: "Savings rate (%)", type: "number", sql: "fpl.savings_rate", ops: COMMON_NUMBER_OPS },
    { key: "emi_to_income_pct", label: "EMI to income (%)", type: "number", sql: "fpl.emi_to_income_pct", ops: COMMON_NUMBER_OPS },
    { key: "total_assets", label: "Total assets (₹)", type: "currency", sql: jsonbSum("assets"), ops: COMMON_NUMBER_OPS },
    { key: "total_liabilities", label: "Total liabilities (₹)", type: "currency", sql: jsonbSum("liabilities"), ops: COMMON_NUMBER_OPS },
    {
      key: "net_worth",
      label: "Net worth (₹)",
      type: "currency",
      sql: `(${jsonbSum("assets")} - ${jsonbSum("liabilities")})`,
      ops: COMMON_NUMBER_OPS,
    },
    {
      key: "emergency_fund_current_value",
      label: "Emergency fund (₹)",
      type: "currency",
      sql: "fpl.emergency_fund_current_value",
      ops: COMMON_NUMBER_OPS,
    },
    {
      key: "life_insurance_sum_assured",
      label: "Life cover (₹)",
      type: "currency",
      sql: "fpl.life_insurance_sum_assured",
      ops: COMMON_NUMBER_OPS,
    },
    {
      key: "health_insurance_sum_assured",
      label: "Health cover (₹)",
      type: "currency",
      sql: "fpl.health_insurance_sum_assured",
      ops: COMMON_NUMBER_OPS,
    },
    {
      key: "goal_count",
      label: "Goals",
      type: "integer",
      sql: "(CASE WHEN jsonb_typeof(fpl.goals) = 'array' THEN jsonb_array_length(fpl.goals) ELSE 0 END)",
      ops: COMMON_NUMBER_OPS,
    },
    { key: "prepared_at", label: "Prepared", type: "datetime", sql: "fpl.prepared_at", ops: COMMON_DATE_OPS },
    { key: "created_at", label: "Created", type: "datetime", sql: "fpl.created_at", ops: COMMON_DATE_OPS },
    { key: "updated_at", label: "Updated", type: "datetime", sql: "fpl.updated_at", ops: COMMON_DATE_OPS },
  ],
  relations: {},
};
