/**
 * Where the New task form uses the request table (components/tasks/RequestTable).
 * Pure. Kept apart from request-lines, which the mobile app copies verbatim.
 */

import type { RequestLine } from "./request-lines";
import type { TaskCategory } from "./request-types";

/** Financial tasks are a table for every firm (2026-12-07); Non-financial and
 *  Insurance only for a firm with the `taskRequestTable` flag (`everyType`). */
export const usesRequestTable = (category: TaskCategory, everyType: boolean) =>
  category === "financial" || (everyType && category !== "general");

/** A firm with `redemptionOnlineOffline` must say Online or Offline on each redemption row. */
export function redemptionRouteProblem(l: Pick<RequestLine, "requestKey" | "mode">, i: number): string | null {
  if (l.requestKey !== "redemption" || l.mode === "online" || l.mode === "offline") return null;
  return `Row ${i + 1}: choose Online or Offline for the redemption.`;
}
