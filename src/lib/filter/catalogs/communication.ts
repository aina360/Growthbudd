/** Communications — /dashboard/communications. */

import type { SubjectCatalog } from "../catalog";
import { COMMON_NUMBER_OPS, COMMON_STRING_OPS, COMMON_DATE_OPS, COMMON_ENUM_OPS } from "../field-ops";

export const communicationCatalog: SubjectCatalog = {
  subject: "communication",
  table: "communications",
  alias: "com",
  fields: [
    { key: "channel", label: "Channel", type: "enum", sql: "com.channel", ops: COMMON_ENUM_OPS, enumValues: ["email", "whatsapp", "sms", "call", "inapp"] },
    { key: "direction", label: "Direction", type: "enum", sql: "com.direction", ops: COMMON_ENUM_OPS, enumValues: ["outbound", "inbound"] },
    {
      key: "status", label: "Status", type: "enum", sql: "com.status", ops: COMMON_ENUM_OPS,
      enumValues: [
        "scheduled", "queued", "sent", "delivered", "read", "replied", "failed", "bounced", "unsubscribed", "cancelled",
        "skipped_consent", "skipped_session", "skipped_compliance", "skipped_rate_limit", "skipped_quota",
        "skipped_frequency_cap", "skipped_no_contact",
      ],
    },
    { key: "status_reason", label: "Status reason", type: "string", sql: "com.status_reason", ops: COMMON_STRING_OPS },
    { key: "template_key", label: "Template", type: "string", sql: "com.template_key", ops: COMMON_STRING_OPS },
    { key: "subject", label: "Subject", type: "string", sql: "(com.payload->'rendered'->>'subject')", ops: COMMON_STRING_OPS },
    { key: "owner_id", label: "Sent by", type: "uuid", sql: "com.user_id", ops: COMMON_ENUM_OPS },
    { key: "investor_id", label: "Client", type: "uuid", sql: "com.investor_id", ops: COMMON_ENUM_OPS },
    { key: "flagged", label: "Flagged", type: "boolean", sql: "(com.flagged_at IS NOT NULL)", ops: ["is_true", "is_false"] },
    { key: "clicked", label: "Link clicked", type: "boolean", sql: "(com.clicked_at IS NOT NULL)", ops: ["is_true", "is_false"] },
    { key: "from_campaign", label: "Campaign send", type: "boolean", sql: "(com.campaign_id IS NOT NULL)", ops: ["is_true", "is_false"] },
    { key: "compliance_score", label: "Compliance score", type: "number", sql: "com.compliance_score", ops: COMMON_NUMBER_OPS },
    { key: "created_at", label: "Created", type: "datetime", sql: "com.created_at", ops: COMMON_DATE_OPS },
    { key: "scheduled_at", label: "Scheduled for", type: "datetime", sql: "com.scheduled_at", ops: COMMON_DATE_OPS },
    { key: "sent_at", label: "Sent", type: "datetime", sql: "com.sent_at", ops: COMMON_DATE_OPS },
    { key: "delivered_at", label: "Delivered", type: "datetime", sql: "com.delivered_at", ops: COMMON_DATE_OPS },
    { key: "read_at", label: "Read", type: "datetime", sql: "com.read_at", ops: COMMON_DATE_OPS },
  ],
  relations: {},
};
