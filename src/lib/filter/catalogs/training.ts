/** Team Trainings — /dashboard/trainings. */

import type { SubjectCatalog } from "../catalog";
import { COMMON_DATE_OPS, COMMON_ENUM_OPS, COMMON_NUMBER_OPS, COMMON_STRING_OPS } from "../field-ops";

// Enum values mirror lib/trainings/entry.ts. The host page scopes the tenant and what the viewer may see.
export const trainingCatalog: SubjectCatalog = {
  subject: "training",
  table: "team_trainings",
  alias: "ttr",
  fields: [
    { key: "title", label: "Topic", type: "string", sql: "ttr.title", ops: COMMON_STRING_OPS },
    { key: "category", label: "Type", type: "enum", sql: "ttr.category", ops: COMMON_ENUM_OPS, enumValues: ["regulatory", "product", "sales", "operations", "certification", "technology", "soft_skills", "other"] },
    { key: "mode", label: "Held", type: "enum", sql: "ttr.mode", ops: COMMON_ENUM_OPS, enumValues: ["in_person", "online", "self_study"] },
    { key: "status", label: "Status", type: "enum", sql: "ttr.status", ops: COMMON_ENUM_OPS, enumValues: ["planned", "completed", "cancelled"] },
    { key: "starts_at", label: "Date", type: "datetime", sql: "ttr.starts_at", ops: COMMON_DATE_OPS },
    { key: "duration_hours", label: "Duration (hours)", type: "number", sql: "(ttr.duration_minutes / 60.0)", ops: COMMON_NUMBER_OPS },
    { key: "trainer", label: "Trainer", type: "string", sql: "ttr.trainer", ops: COMMON_STRING_OPS },
    { key: "organisation", label: "Organisation", type: "string", sql: "ttr.organisation", ops: COMMON_STRING_OPS },
    { key: "is_mandatory", label: "Compulsory", type: "boolean", sql: "ttr.is_mandatory", ops: ["is_true", "is_false"] },
    { key: "repeat_months", label: "Repeats every (months)", type: "number", sql: "ttr.repeat_months", ops: COMMON_NUMBER_OPS },
    { key: "created_by_id", label: "Set up by", type: "uuid", sql: "ttr.created_by", ops: COMMON_ENUM_OPS },
    { key: "created_at", label: "Added", type: "datetime", sql: "ttr.created_at", ops: COMMON_DATE_OPS },
  ],
  relations: {},
};
