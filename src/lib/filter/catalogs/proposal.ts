/** Proposals — /dashboard/proposals. */

import type { SubjectCatalog } from "../catalog";
import { COMMON_NUMBER_OPS, COMMON_STRING_OPS, COMMON_DATE_OPS, COMMON_ENUM_OPS } from "../field-ops";

export const proposalCatalog: SubjectCatalog = {
  subject: "proposal",
  table: "proposals",
  alias: "prp",
  fields: [
    {
      key: "status", label: "Status", type: "enum", sql: "prp.status", ops: COMMON_ENUM_OPS,
      enumValues: ["draft", "ready", "sent", "viewed", "changes_requested", "accepted", "partially_approved", "executed", "rejected", "expired"],
    },
    { key: "type", label: "Type", type: "enum", sql: "prp.type", ops: COMMON_ENUM_OPS, enumValues: ["comprehensive", "mutual_fund", "insurance", "pms", "aif", "mixed"] },
    { key: "risk_rating", label: "Risk rating", type: "enum", sql: "prp.risk_rating", ops: COMMON_ENUM_OPS, enumValues: ["conservative", "moderate", "aggressive", "mixed"] },
    { key: "recipient_type", label: "Prepared for", type: "enum", sql: "prp.recipient_type", ops: COMMON_ENUM_OPS, enumValues: ["investor", "lead", "family"] },
    { key: "proposal_number", label: "Proposal number", type: "string", sql: "prp.proposal_number", ops: COMMON_STRING_OPS },
    { key: "title", label: "Title", type: "string", sql: "prp.title", ops: COMMON_STRING_OPS },
    { key: "client_name", label: "Client / lead", type: "string", sql: "prp.recipient_name", ops: COMMON_STRING_OPS },
    { key: "owner_id", label: "Prepared by", type: "uuid", sql: "prp.prepared_by_user_id", ops: COMMON_ENUM_OPS },
    { key: "investor_id", label: "Client", type: "uuid", sql: "prp.investor_id", ops: COMMON_ENUM_OPS },
    { key: "branch_id", label: "Branch", type: "uuid", sql: "prp.branch_id", ops: COMMON_ENUM_OPS },
    { key: "total_investment", label: "Invest amount (₹)", type: "currency", sql: "prp.total_investment", ops: COMMON_NUMBER_OPS },
    { key: "expected_corpus", label: "Projected corpus (₹)", type: "currency", sql: "prp.expected_corpus", ops: COMMON_NUMBER_OPS },
    { key: "executed_amount", label: "Executed amount (₹)", type: "currency", sql: "prp.executed_amount", ops: COMMON_NUMBER_OPS },
    { key: "version", label: "Version", type: "integer", sql: "prp.version", ops: COMMON_NUMBER_OPS },
    { key: "view_count", label: "Times viewed", type: "integer", sql: "prp.view_count", ops: COMMON_NUMBER_OPS },
    { key: "created_at", label: "Created", type: "datetime", sql: "prp.created_at", ops: COMMON_DATE_OPS },
    { key: "valid_until", label: "Valid till", type: "datetime", sql: "prp.valid_until", ops: COMMON_DATE_OPS },
    { key: "sent_at", label: "Sent on", type: "datetime", sql: "prp.sent_at", ops: COMMON_DATE_OPS },
    { key: "viewed_at", label: "First viewed", type: "datetime", sql: "prp.viewed_at", ops: COMMON_DATE_OPS },
    { key: "accepted_at", label: "Accepted on", type: "datetime", sql: "prp.accepted_at", ops: COMMON_DATE_OPS },
  ],
  relations: {},
};
