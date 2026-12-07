/** The client-safe half of lib/filter/list-filter: the URL codec. */
import { FilterASTSchema, astDepth, MAX_AST_DEPTH, type FilterAST } from "./ast";

export const ADVANCED_LIST_FILTER_FLAG = "advancedListFilter";

export function encodeAdv(ast: FilterAST): string {
  const json = JSON.stringify(ast);
  const b64 = typeof window === "undefined" ? Buffer.from(json, "utf8").toString("base64") : btoa(unescape(encodeURIComponent(json)));
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeAdv(raw: string | null | undefined): FilterAST | null {
  if (!raw || raw.length > 8000) return null;
  try {
    const b64 = raw.replace(/-/g, "+").replace(/_/g, "/");
    const json = typeof window === "undefined" ? Buffer.from(b64, "base64").toString("utf8") : decodeURIComponent(escape(atob(b64)));
    const parsed = FilterASTSchema.safeParse(JSON.parse(json));
    if (!parsed.success || astDepth(parsed.data) > MAX_AST_DEPTH) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

/** How many conditions the filter holds (for the button's badge). */
export function countConditions(ast: FilterAST | null): number {
  if (!ast) return 0;
  if ((ast as { type?: string }).type === "group") return ((ast as { children: FilterAST[] }).children ?? []).reduce((n, c) => n + countConditions(c), 0);
  return 1;
}

