/**
 * A task's "Type of task" — General, Financial, Non-financial or Insurance — in
 * SQL, by the same list the New task form uses (request-types categoryOfType;
 * tests/task-mis.test.ts holds the two together). Safe for server and client.
 */
import { MULTI_EQUITY, MULTI_FINANCIAL, MULTI_SERVICE, REQUEST_TYPES, REQUEST_TYPE_BY_KEY, type TaskCategory } from "./request-types";

export const TASK_CATEGORY_NAME: Record<TaskCategory, string> = {
  financial: "Financial", non_financial: "Non-financial", insurance: "Insurance", equity: "Equity Team", general: "General",
};
/** The order they are listed in. */
export const TASK_CATEGORIES = ["financial", "non_financial", "insurance", "equity", "general"] as const satisfies readonly TaskCategory[];

const keysOf = (c: TaskCategory) => [
  ...new Set([...REQUEST_TYPES.map((r) => r.key), ...Object.keys(REQUEST_TYPE_BY_KEY)]),
].filter((k) => REQUEST_TYPE_BY_KEY[k]?.category === c);
const inList = (keys: string[]) => keys.map((k) => `'${k.replace(/'/g, "''")}'`).join(", ");

/** SQL text giving the name above for a type column; every value in it is one of our own keys. */
export function taskCategorySql(typeColumn: string): string {
  return `(CASE WHEN ${typeColumn} IN (${inList(["financial", MULTI_FINANCIAL, ...keysOf("financial")])}) THEN 'Financial'` +
    ` WHEN ${typeColumn} IN (${inList(["non_financial", MULTI_SERVICE, ...keysOf("non_financial")])}) THEN 'Non-financial'` +
    ` WHEN ${typeColumn} IN (${inList(keysOf("insurance"))}) THEN 'Insurance'` +
    ` WHEN ${typeColumn} IN (${inList([MULTI_EQUITY, ...keysOf("equity")])}) THEN 'Equity Team' ELSE 'General' END)`;
}
