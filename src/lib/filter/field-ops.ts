/**
 * Operator sets shared by every field catalog (catalog.ts and catalogs/*).
 * Kept apart from catalog.ts so a catalog file can import them without an
 * import cycle.
 */

import type { FilterOperator } from "./ast";

export const COMMON_NUMBER_OPS: FilterOperator[] = [
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  "between",
  "not_between",
  "is_null",
  "is_not_null",
];

export const COMMON_STRING_OPS: FilterOperator[] = [
  "eq",
  "ne",
  "contains",
  "not_contains",
  "starts_with",
  "ends_with",
  "in",
  "not_in",
  "is_empty",
  "is_not_empty",
];

export const COMMON_DATE_OPS: FilterOperator[] = [
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  "between",
  "is_null",
  "is_not_null",
  "date_period",
  "date_within",
  "date_before",
  "date_after",
  "date_in_next",
  "date_in_last",
  "date_today",
  "date_yesterday",
  "date_tomorrow",
  "date_is_anniversary",
];

export const COMMON_ENUM_OPS: FilterOperator[] = ["eq", "ne", "in", "not_in", "is_null", "is_not_null"];
