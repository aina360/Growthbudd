/** Leave applications — /dashboard/leave-applications. */

import type { SubjectCatalog } from "../catalog";
import { COMMON_NUMBER_OPS, COMMON_STRING_OPS, COMMON_DATE_OPS, COMMON_ENUM_OPS } from "../field-ops";

// Enum values mirror LEAVE_TYPES / LEAVE_DURATIONS / LEAVE_STATUSES in
// src/db/schema/leave.ts (inlined so this catalog never pulls the Drizzle
// schema into a client bundle).
export const leaveApplicationCatalog: SubjectCatalog = {
  subject: "leave_application",
  table: "leave_applications",
  alias: "lva",
  fields: [
    // owner_id so the popover offers the applicant by name (lib/filter/options).
    { key: "owner_id", label: "Employee", type: "uuid", sql: "lva.employee_user_id", ops: COMMON_ENUM_OPS },
    { key: "status", label: "Status", type: "enum", sql: "lva.status", ops: COMMON_ENUM_OPS, enumValues: ["requested", "approved", "rejected", "cancelled"] },
    { key: "leave_type", label: "Leave type", type: "enum", sql: "lva.leave_type", ops: COMMON_ENUM_OPS, enumValues: ["casual", "sick", "earned", "unpaid", "comp_off", "other"] },
    { key: "duration", label: "Duration", type: "enum", sql: "lva.duration", ops: COMMON_ENUM_OPS, enumValues: ["full_day", "half_day"] },
    { key: "from_date", label: "From", type: "date", sql: "lva.from_date", ops: COMMON_DATE_OPS },
    { key: "to_date", label: "To", type: "date", sql: "lva.to_date", ops: COMMON_DATE_OPS },
    { key: "no_of_days", label: "Days", type: "number", sql: "lva.no_of_days", ops: COMMON_NUMBER_OPS },
    { key: "reason", label: "Reason", type: "string", sql: "lva.reason", ops: COMMON_STRING_OPS },
    { key: "decided_at", label: "Decided on", type: "datetime", sql: "lva.decided_at", ops: COMMON_DATE_OPS },
    { key: "created_at", label: "Applied on", type: "datetime", sql: "lva.created_at", ops: COMMON_DATE_OPS },
  ],
  relations: {},
};
