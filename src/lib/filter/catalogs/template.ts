/** Message templates — /dashboard/templates. */

import type { SubjectCatalog } from "../catalog";
import { COMMON_STRING_OPS, COMMON_DATE_OPS, COMMON_ENUM_OPS } from "../field-ops";

export const templateCatalog: SubjectCatalog = {
  subject: "template",
  table: "templates",
  alias: "mtp",
  fields: [
    { key: "channel", label: "Channel", type: "enum", sql: "mtp.channel", ops: COMMON_ENUM_OPS, enumValues: ["whatsapp", "email", "sms", "inapp"] },
    { key: "category", label: "Category", type: "enum", sql: "mtp.category", ops: COMMON_ENUM_OPS, enumValues: ["transactional", "utility", "marketing", "authentication"] },
    { key: "status", label: "Status", type: "enum", sql: "mtp.status", ops: COMMON_ENUM_OPS, enumValues: ["draft", "pending_approval", "approved", "rejected", "paused", "archived"] },
    { key: "locale", label: "Language", type: "string", sql: "mtp.locale", ops: COMMON_STRING_OPS },
    { key: "name", label: "Name", type: "string", sql: "mtp.name", ops: COMMON_STRING_OPS },
    { key: "key", label: "Key", type: "string", sql: "mtp.key", ops: COMMON_STRING_OPS },
    { key: "created_at", label: "Created", type: "datetime", sql: "mtp.created_at", ops: COMMON_DATE_OPS },
    { key: "updated_at", label: "Last updated", type: "datetime", sql: "mtp.updated_at", ops: COMMON_DATE_OPS },
  ],
  relations: {},
};
