/**
 * The RM / Branch picker lists for a report page that applies those filters
 * itself (bottlenecks, business MIS, the tax reports) — SERVER-ONLY.
 *
 * The lists follow what the viewer may see: a branch-locked viewer gets the
 * people of that branch and no branch picker; a team viewer gets their team.
 * The filters only ever narrow the page's own access rule, so a stale or
 * hand-typed id can never widen anything — at worst it empties the page.
 */

import { sql } from "drizzle-orm";
import type { FilterOption } from "@/lib/reports/access";

export async function peopleOptions(
  tx: any,
  limitTo: { branchId?: string | null; userIds?: string[] | null } = {},
): Promise<{ people: FilterOption[]; branches: FilterOption[] }> {
  const ids = (limitTo.userIds ?? []).filter((v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v));
  const where = limitTo.userIds
    ? ids.length
      ? sql`AND id IN (${sql.join(ids.map((v) => sql`${v}::uuid`), sql`, `)})`
      : sql`AND FALSE`
    : limitTo.branchId
      ? sql`AND branch_id = ${limitTo.branchId}::uuid`
      : sql``;
  const people = (await tx.execute(sql`SELECT id, name FROM users WHERE status = 'active' ${where} ORDER BY name`)).rows as Array<{ id: string; name: string }>;
  // A locked or team viewer has no branch to choose between.
  const branches =
    limitTo.branchId || limitTo.userIds
      ? []
      : ((await tx.execute(sql`SELECT id, name FROM branches ORDER BY name`)).rows as Array<{ id: string; name: string }>);
  return {
    people: people.map((u) => ({ value: String(u.id), label: String(u.name) })),
    branches: branches.map((b) => ({ value: String(b.id), label: String(b.name) })),
  };
}
