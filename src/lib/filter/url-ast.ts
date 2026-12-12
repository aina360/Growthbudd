/**
 * Puts a FilterAST group (the Zoho-style "Advanced filter" a user builds in
 * <AdvancedFilterButton>) into a single URL search param, and reads it back.
 *
 * Plain JSON, not base64 — URLSearchParams already percent-encodes it, and a
 * plain string is what both the client popover (building the next URL) and
 * the server page (reading searchParams) need, with no Buffer/btoa split
 * between the two runtimes.
 */

import { FilterASTSchema, type Group } from "./ast";

export const ADVANCED_FILTER_PARAM = "af";

export function encodeAdvancedFilter(group: Group): string {
  return JSON.stringify(group);
}

/** Parses + validates an `af` param. Returns null for empty/missing/invalid
 *  input (an edited-by-hand URL is dropped silently rather than erroring the page) —
 *  and also for an empty group (no conditions = no filter to apply). */
export function decodeAdvancedFilter(raw: string | undefined | null): Group | null {
  if (!raw) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = FilterASTSchema.safeParse(json);
  if (!parsed.success || parsed.data.type !== "group") return null;
  return completeGroup(parsed.data);
}

const NO_VALUE_OPS = new Set<string>([
  "is_empty", "is_not_empty", "is_null", "is_not_null", "is_true", "is_false",
  "date_today", "date_yesterday", "date_tomorrow", "date_is_anniversary",
]);
const DURATION_OPS = new Set<string>(["date_within", "date_in_last", "date_in_next"]);

const isBlank = (v: unknown) =>
  v == null || (typeof v === "string" && !v.trim()) || (typeof v === "number" && Number.isNaN(v));

/**
 * The group with every UNFINISHED condition removed (a row added but never
 * given a value), or null when none is left. Without this an empty row would
 * reach Postgres as "" for a number or date and fail the whole page.
 */
export function completeGroup(group: Group): Group | null {
  const children = group.children.map(completeNode).filter((c): c is Group["children"][number] => !!c);
  return children.length ? { ...group, children } : null;
}

function completeNode(node: Group["children"][number]): Group["children"][number] | null {
  if (node.type === "group") return completeGroup(node);
  if (node.field.kind !== "attr" || NO_VALUE_OPS.has(node.op)) return node;
  if (DURATION_OPS.has(node.op)) {
    // The builder shows "7 days" until it is changed, so that is what it means.
    const duration = node.duration ?? { amount: 7, unit: "day" as const };
    return duration.amount > 0 ? { ...node, duration } : null;
  }
  const v = node.value;
  if (node.op === "between" || node.op === "not_between") {
    return Array.isArray(v) && v.length === 2 && !v.some(isBlank) ? node : null;
  }
  if (node.op === "in" || node.op === "not_in") return Array.isArray(v) && v.length ? node : null;
  return isBlank(v) ? null : node;
}

/** How many leaf conditions a group holds — the popover's badge count. */
export function countPredicates(node: Group["children"][number]): number {
  if (node.type === "predicate") return 1;
  return node.children.reduce((n: number, c) => n + countPredicates(c), 0);
}

export const EMPTY_ADVANCED_FILTER: Group = { type: "group", op: "AND", children: [] };

/** Does the group hold a condition on this field? A list that hides some rows
 *  by default (exited clients, closed tickets) stops doing so when the filter
 *  asks about the very field it hides them by. */
export function filterMentions(group: Group | null, key: string): boolean {
  return !!group && group.children.some((c) =>
    c.type === "group" ? filterMentions(c, key) : c.field.kind === "attr" && c.field.path === key);
}

/** The older condition builder's param (Clients and Tasks, 2026-12-07): the same
 *  AST, base64url-encoded. Links and saved views made with it still open. */
const LEGACY_FILTER_PARAM = "adv";

function decodeLegacyFilter(raw: string | undefined): Group | null {
  if (!raw || raw.length > 8000) return null;
  try {
    return decodeAdvancedFilter(Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
  } catch {
    return null;
  }
}

/** Where a page opened with `?adv=` should go instead (`?af=`, every other
 *  param kept), or null when the URL has no such param. Server pages only. */
export function legacyFilterHref(path: string, sp: Record<string, string | undefined>): string | null {
  if (!sp[LEGACY_FILTER_PARAM]) return null;
  const next = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (v && k !== LEGACY_FILTER_PARAM) next.set(k, v);
  const old = decodeLegacyFilter(sp[LEGACY_FILTER_PARAM]);
  if (old && !next.has(ADVANCED_FILTER_PARAM)) next.set(ADVANCED_FILTER_PARAM, encodeAdvancedFilter(old));
  const qs = next.toString();
  return qs ? `${path}?${qs}` : path;
}
