/**
 * The task list's Tags filter — one rule for the web page, GET /api/tasks and
 * its counts (/api/tasks/kpis): a task with ANY of the chosen tags.
 */

import { sql, type SQL } from "drizzle-orm";

export function taskTagConds(tags: string[]): SQL[] {
  const wanted = tags.map((t) => t.trim()).filter(Boolean).slice(0, 50);
  return wanted.length ? [sql`tasks.tags ?| ARRAY[${sql.join(wanted.map((t) => sql`${t}`), sql`, `)}]::text[]`] : [];
}

/** The firm's task tags in use, for the filter's choices. Names the tenant: the policy alone cannot use an index. */
export const taskTagsInUseSql = (tenantId: string): SQL => sql`
  SELECT DISTINCT jsonb_array_elements_text(tags) AS tag
  FROM tasks
  WHERE tenant_id = ${tenantId}::uuid AND deleted_at IS NULL
    AND tags IS NOT NULL AND jsonb_typeof(tags) = 'array'
  ORDER BY tag ASC
  LIMIT 100
`;
