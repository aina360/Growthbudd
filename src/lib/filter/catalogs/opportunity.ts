/** Opportunities — /dashboard/opportunities. */

import type { SubjectCatalog } from "../catalog";
import { COMMON_NUMBER_OPS, COMMON_STRING_OPS, COMMON_DATE_OPS, COMMON_ENUM_OPS } from "../field-ops";
import { OPPORTUNITY_PRODUCT_KEYS, OPPORTUNITY_SOURCES } from "@/lib/opportunities/products";
import { OPPORTUNITY_STAGES } from "@/lib/opportunities/stages";

export const opportunityCatalog: SubjectCatalog = {
  subject: "opportunity",
  table: "client_opportunities",
  alias: "opp",
  fields: [
    { key: "status", label: "Status", type: "enum", sql: "opp.status", ops: COMMON_ENUM_OPS, enumValues: ["open", "won", "lost"] },
    { key: "product", label: "Product", type: "enum", sql: "opp.product", ops: COMMON_ENUM_OPS, enumValues: [...OPPORTUNITY_PRODUCT_KEYS] },
    { key: "pipeline", label: "Pipeline", type: "enum", sql: "opp.pipeline", ops: COMMON_ENUM_OPS, enumValues: ["mf", "insurance", "general"] },
    {
      // The journey step — the opportunity's blueprint instance (board.ts reads it the same way).
      key: "stage", label: "Journey step", type: "enum", ops: COMMON_ENUM_OPS,
      sql: "COALESCE((SELECT bi.current_stage_key FROM blueprint_instances bi WHERE bi.tenant_id = opp.tenant_id AND bi.subject_type = 'opportunity' AND bi.subject_id = opp.id LIMIT 1), 'identified')",
      enumValues: OPPORTUNITY_STAGES.map((s) => s.key),
    },
    { key: "investment_mode", label: "SIP / lumpsum", type: "enum", sql: "opp.investment_mode", ops: COMMON_ENUM_OPS, enumValues: ["sip", "lumpsum"] },
    { key: "source", label: "Source", type: "enum", sql: "opp.source", ops: COMMON_ENUM_OPS, enumValues: [...OPPORTUNITY_SOURCES] },
    { key: "owner_id", label: "Owner", type: "uuid", sql: "opp.owner_id", ops: COMMON_ENUM_OPS },
    { key: "investor_id", label: "Client", type: "uuid", sql: "opp.investor_id", ops: COMMON_ENUM_OPS },
    { key: "expected_value", label: "Expected value (₹)", type: "currency", sql: "opp.expected_value", ops: COMMON_NUMBER_OPS },
    { key: "parked", label: "Put off till later", type: "boolean", sql: "(opp.status = 'open' AND opp.parked_at IS NOT NULL)", ops: ["is_true", "is_false"] },
    { key: "revisit_on", label: "Revisit on", type: "date", sql: "opp.revisit_on", ops: COMMON_DATE_OPS },
    { key: "park_count", label: "Times put off", type: "integer", sql: "opp.park_count", ops: COMMON_NUMBER_OPS },
    { key: "lost_reason", label: "Lost reason", type: "string", sql: "opp.lost_reason", ops: COMMON_STRING_OPS },
    { key: "created_at", label: "Opened", type: "datetime", sql: "opp.created_at", ops: COMMON_DATE_OPS },
    { key: "won_at", label: "Won on", type: "datetime", sql: "opp.won_at", ops: COMMON_DATE_OPS },
    { key: "lost_at", label: "Lost on", type: "datetime", sql: "opp.lost_at", ops: COMMON_DATE_OPS },
  ],
  relations: {},
};
