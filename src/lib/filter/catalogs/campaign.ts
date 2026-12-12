/** Campaigns — /dashboard/campaigns. */

import type { SubjectCatalog } from "../catalog";
import { COMMON_NUMBER_OPS, COMMON_STRING_OPS, COMMON_DATE_OPS, COMMON_ENUM_OPS } from "../field-ops";

export const campaignCatalog: SubjectCatalog = {
  subject: "campaign",
  table: "campaigns",
  alias: "cmp",
  fields: [
    {
      key: "kind", label: "Type", type: "enum", sql: "cmp.kind", ops: COMMON_ENUM_OPS,
      enumValues: ["social_media", "whatsapp", "email", "webinar", "seminar", "referral", "google_business", "paid_ads", "sms", "content", "other"],
    },
    { key: "channel", label: "Channel", type: "enum", sql: "cmp.channel", ops: COMMON_ENUM_OPS, enumValues: ["email", "whatsapp", "sms"] },
    { key: "status", label: "Status", type: "enum", sql: "cmp.status", ops: COMMON_ENUM_OPS, enumValues: ["draft", "scheduled", "sending", "sent", "paused", "cancelled"] },
    { key: "content_status", label: "Content", type: "enum", sql: "cmp.content_status", ops: COMMON_ENUM_OPS, enumValues: ["not_started", "drafting", "ready", "published"] },
    { key: "compliance_check_status", label: "Compliance", type: "enum", sql: "cmp.compliance_check_status", ops: COMMON_ENUM_OPS, enumValues: ["pending", "cleared", "blocked", "not_required"] },
    { key: "approval_status", label: "Approval", type: "enum", sql: "cmp.approval_status", ops: COMMON_ENUM_OPS, enumValues: ["pending", "approved", "rejected", "not_required"] },
    { key: "recurrence", label: "Repeats", type: "enum", sql: "cmp.recurrence", ops: COMMON_ENUM_OPS, enumValues: ["none", "daily", "weekly", "monthly"] },
    { key: "name", label: "Campaign", type: "string", sql: "cmp.name", ops: COMMON_STRING_OPS },
    { key: "theme", label: "Theme", type: "string", sql: "cmp.theme", ops: COMMON_STRING_OPS },
    { key: "target_audience", label: "Audience", type: "string", sql: "cmp.target_audience", ops: COMMON_STRING_OPS },
    { key: "owner_id", label: "Created by", type: "uuid", sql: "cmp.created_by_user_id", ops: COMMON_ENUM_OPS },
    { key: "leads_generated", label: "Leads generated", type: "integer", sql: "cmp.leads_generated", ops: COMMON_NUMBER_OPS },
    { key: "meetings_booked", label: "Meetings booked", type: "integer", sql: "cmp.meetings_booked", ops: COMMON_NUMBER_OPS },
    { key: "clients_converted", label: "Clients converted", type: "integer", sql: "cmp.clients_converted", ops: COMMON_NUMBER_OPS },
    { key: "campaign_cost", label: "Cost (₹)", type: "currency", sql: "cmp.campaign_cost", ops: COMMON_NUMBER_OPS },
    { key: "total_recipients", label: "Recipients", type: "integer", sql: "cmp.total_recipients", ops: COMMON_NUMBER_OPS },
    { key: "start_date", label: "Starts", type: "datetime", sql: "cmp.start_date", ops: COMMON_DATE_OPS },
    { key: "end_date", label: "Ends", type: "datetime", sql: "cmp.end_date", ops: COMMON_DATE_OPS },
    { key: "created_at", label: "Created", type: "datetime", sql: "cmp.created_at", ops: COMMON_DATE_OPS },
  ],
  relations: {},
};
