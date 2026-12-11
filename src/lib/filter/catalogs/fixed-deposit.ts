/** Fixed deposits — /dashboard/fixed-deposits. */

import type { SubjectCatalog } from "../catalog";
import { COMMON_NUMBER_OPS, COMMON_STRING_OPS, COMMON_DATE_OPS, COMMON_ENUM_OPS } from "../field-ops";

export const fixedDepositCatalog: SubjectCatalog = {
  subject: "fixed_deposit",
  table: "fixed_deposits",
  alias: "fxd",
  fields: [
    { key: "status", label: "Status", type: "enum", sql: "fxd.status", ops: COMMON_ENUM_OPS, enumValues: ["applied", "active", "matured", "renewed", "closed_early", "cancelled"] },
    { key: "issuer", label: "Bank / company", type: "string", sql: "fxd.issuer", ops: COMMON_STRING_OPS },
    { key: "issuer_type", label: "Issuer type", type: "enum", sql: "fxd.issuer_type", ops: COMMON_ENUM_OPS, enumValues: ["bank", "small_finance_bank", "corporate", "nbfc", "post_office", "other"] },
    { key: "scheme_name", label: "Scheme", type: "string", sql: "fxd.scheme_name", ops: COMMON_STRING_OPS },
    { key: "investor_id", label: "Client", type: "uuid", sql: "fxd.investor_id", ops: COMMON_ENUM_OPS },
    { key: "rm_id", label: "Relationship manager", type: "uuid", sql: "fxd.rm_id", ops: COMMON_ENUM_OPS },
    { key: "principal", label: "Amount deposited (₹)", type: "currency", sql: "fxd.principal", ops: COMMON_NUMBER_OPS },
    { key: "maturity_amount", label: "Maturity amount (₹)", type: "currency", sql: "fxd.maturity_amount", ops: COMMON_NUMBER_OPS },
    { key: "interest_rate", label: "Interest rate (%)", type: "number", sql: "fxd.interest_rate", ops: COMMON_NUMBER_OPS },
    { key: "deposit_date", label: "Deposit date", type: "date", sql: "fxd.deposit_date", ops: COMMON_DATE_OPS },
    { key: "maturity_date", label: "Maturity date", type: "date", sql: "fxd.maturity_date", ops: COMMON_DATE_OPS },
    { key: "tenure_months", label: "Tenure (months)", type: "integer", sql: "fxd.tenure_months", ops: COMMON_NUMBER_OPS },
    { key: "payout", label: "Payout", type: "enum", sql: "fxd.payout", ops: COMMON_ENUM_OPS, enumValues: ["cumulative", "monthly", "quarterly", "half_yearly", "yearly"] },
    { key: "holding", label: "Holding", type: "enum", sql: "fxd.holding", ops: COMMON_ENUM_OPS, enumValues: ["single", "joint", "either_or_survivor"] },
    { key: "tax_form", label: "Tax form", type: "enum", sql: "fxd.tax_form", ops: COMMON_ENUM_OPS, enumValues: ["none", "15g", "15h"] },
    { key: "auto_renew", label: "Auto-renew", type: "boolean", sql: "fxd.auto_renew", ops: ["is_true", "is_false"] },
    { key: "senior_citizen", label: "Senior citizen", type: "boolean", sql: "fxd.senior_citizen", ops: ["is_true", "is_false"] },
    { key: "fd_number", label: "FD number", type: "string", sql: "fxd.fd_number", ops: COMMON_STRING_OPS },
    { key: "created_at", label: "Added", type: "datetime", sql: "fxd.created_at", ops: COMMON_DATE_OPS },
  ],
  relations: {},
};
