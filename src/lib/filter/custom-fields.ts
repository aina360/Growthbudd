/**
 * A firm's custom fields in the filter catalog (the Advanced filter on Clients
 * and Leads, and everywhere else those two subjects are filtered).
 *
 * The catalog is fixed code; a custom field belongs to one firm. So its TYPE
 * travels in the field key — `cfs_<key>` is a choice, `cfa_<key>` a number, the
 * same prefixes the list's own Filters use (lib/investors/field-filters.ts) —
 * and the definition is built from the key alone: the list, its export and
 * "Select all" need no database lookup to agree. The key is pattern-checked
 * before it reaches SQL, and it can only read the record's own `custom_fields`.
 */
import type { FieldDef } from "./catalog";
import type { FilterOperator } from "./ast";
import { COMMON_DATE_OPS, COMMON_ENUM_OPS, COMMON_NUMBER_OPS } from "./field-ops";

const KEY = /^(cft|cfs|cfm|cfb|cfd|cfa)_([a-z0-9_]{1,60})$/;

export type CustomFilterSource = { key: string; label: string; type: string; options?: string[] | null };

/** "Contains" first: it is what a new condition on a typed field starts as. */
const TEXT_OPS: FilterOperator[] = ["contains", "eq", "ne", "not_contains", "starts_with", "ends_with", "in", "not_in", "is_empty", "is_not_empty"];
const SET_OPS: FilterOperator[] = ["in", "not_in", "is_null", "is_not_null"];

export const isCustomFilterKey = (key: string): boolean => KEY.test(key);

/** The definition a filter key stands for, over the subject's table alias; null for any other key. */
export function customFilterField(alias: string, filterKey: string): FieldDef | null {
  const m = KEY.exec(filterKey);
  if (!m) return null;
  const [, kind, field] = m;
  const text = `(${alias}.custom_fields->>'${field}')`;
  const base = { key: filterKey, label: "Custom field" };
  switch (kind) {
    case "cfs":
      return { ...base, type: "enum", sql: text, ops: COMMON_ENUM_OPS };
    case "cfm":
      return { ...base, type: "multi_enum", sql: `(${alias}.custom_fields->'${field}')`, ops: SET_OPS };
    case "cfb":
      return { ...base, type: "boolean", sql: `(COALESCE(${text}, 'false') = 'true')`, ops: ["is_true", "is_false"] };
    // Only a well-formed value is compared: what else is stored reads as blank.
    case "cfd":
      return { ...base, type: "date", sql: `(CASE WHEN ${text} ~ '^\\d{4}-\\d{2}-\\d{2}' THEN left(${text}, 10)::date END)`, ops: COMMON_DATE_OPS };
    case "cfa":
      return { ...base, type: "number", sql: `(CASE WHEN ${text} ~ '^-?\\d+(\\.\\d+)?$' THEN ${text}::numeric END)`, ops: COMMON_NUMBER_OPS };
    default:
      // Never null, so "does not contain" finds the records with nothing there too.
      return { ...base, type: "string", sql: `COALESCE(${text}, '')`, ops: TEXT_OPS };
  }
}

/** The filter key of a firm's field, by its type. */
function filterKey(d: CustomFilterSource): string {
  const choices = (d.options ?? []).length > 0;
  const prefix =
    d.type === "select" || d.type === "radio" ? (choices ? "cfs" : "cft")
    : d.type === "multiselect" ? (choices ? "cfm" : "cft")
    : d.type === "checkbox" ? "cfb"
    : d.type === "date" ? "cfd"
    : d.type === "number" || d.type === "currency" ? "cfa"
    : "cft";
  return `${prefix}_${d.key}`;
}

/**
 * The firm's definitions as filter fields, for the builder. A name already used
 * by a built-in field is marked, so the two can be told apart.
 */
export function customFilterFields(defs: CustomFilterSource[], builtIn: readonly { label: string }[]): FieldDef[] {
  const taken = new Set(builtIn.map((f) => f.label.toLowerCase()));
  return defs.flatMap((d) => {
    // The builder never sends this SQL; the server builds its own from the key.
    const def = customFilterField("x", filterKey(d));
    if (!def) return [];
    const label = taken.has(d.label.toLowerCase()) ? `${d.label} (custom)` : d.label;
    const choices = def.type === "enum" || def.type === "multi_enum" ? d.options ?? [] : undefined;
    return [{ ...def, label, enumValues: choices }];
  });
}
