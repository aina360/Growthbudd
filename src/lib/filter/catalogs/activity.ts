/** Activities — /dashboard/activities. */

import type { SubjectCatalog } from "../catalog";
import { COMMON_NUMBER_OPS, COMMON_STRING_OPS, COMMON_DATE_OPS, COMMON_ENUM_OPS } from "../field-ops";

export const activityCatalog: SubjectCatalog = {
  subject: "activity",
  table: "activities",
  alias: "act",
  fields: [
    { key: "kind", label: "Type", type: "enum", sql: "act.kind", ops: COMMON_ENUM_OPS, enumValues: ["call", "visit", "note", "whatsapp", "email", "sms", "other"] },
    { key: "direction", label: "Direction", type: "enum", sql: "act.direction", ops: COMMON_ENUM_OPS, enumValues: ["outbound", "inbound"] },
    {
      key: "status", label: "Outcome", type: "enum", sql: "act.status", ops: COMMON_ENUM_OPS,
      enumValues: ["completed", "answered", "no_answer", "busy", "failed", "left_voicemail", "no_show"],
    },
    { key: "subject_type", label: "With a", type: "enum", sql: "act.subject_type", ops: COMMON_ENUM_OPS, enumValues: ["investor", "lead", "family"] },
    { key: "client_name", label: "Client / lead", type: "string", sql: "act.subject_name", ops: COMMON_STRING_OPS },
    { key: "subject", label: "Subject", type: "string", sql: "act.subject", ops: COMMON_STRING_OPS },
    { key: "notes", label: "Notes", type: "string", sql: "act.notes", ops: COMMON_STRING_OPS },
    { key: "location_label", label: "Location", type: "string", sql: "act.location_label", ops: COMMON_STRING_OPS },
    { key: "owner_id", label: "Logged by", type: "uuid", sql: "act.owner_user_id", ops: COMMON_ENUM_OPS },
    { key: "duration_min", label: "Duration (min)", type: "number", sql: "(act.duration_sec / 60.0)", ops: COMMON_NUMBER_OPS },
    { key: "occurred_at", label: "When", type: "datetime", sql: "act.occurred_at", ops: COMMON_DATE_OPS },
    { key: "next_followup_at", label: "Next follow-up", type: "datetime", sql: "act.next_followup_at", ops: COMMON_DATE_OPS },
    { key: "created_at", label: "Logged on", type: "datetime", sql: "act.created_at", ops: COMMON_DATE_OPS },
  ],
  relations: {},
};
