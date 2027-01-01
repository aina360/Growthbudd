/**
 * Sheet view — "someone changed this while you were editing".
 *
 * The sheet sends `expected`: what each cell it is about to write showed when
 * it was opened. If the record says otherwise now, nothing is written and the
 * sheet asks which value to keep. Every other caller sends no `expected` and is
 * unaffected.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { sheetConflicts } from "./core";

export type SheetClash = { conflicts: Record<string, string>; by: string | null };

export async function findSheetClash(
  tx: Tx,
  args: { tenantId: string; entityType: "lead" | "investor" | "business_entry"; entityId: string; now: Record<string, string>; expected: Record<string, string> | undefined },
): Promise<SheetClash | null> {
  const conflicts = sheetConflicts(args.now, args.expected);
  if (!conflicts) return null;
  // Who: only someone the trail shows changing one of these fields in the last
  // day. An import or a sync leaves no such row, and then the sheet says
  // "Someone" rather than naming the wrong person. The trail stores a large
  // record (a client) as the opening text of its JSON, so the value is read out
  // of that text when there is no key to read.
  const value = (side: "before" | "after") => {
    const col = sql.raw(`a.${side}`);
    return sql`COALESCE((${col} -> f.k)::text, substring(${col} ->> 'preview' from '"' || f.k || '":("[^"]*"|[{][^}]*[}]|[^,}]*)'))`;
  };
  const fields = Object.keys(conflicts).flatMap((k) => (k === "city" ? ["city", "address"] : k === "reviewFrequency" ? [k, "reviewFrequencyDays"] : [k]));
  const last = (await tx.execute(sql`
    SELECT u.name FROM audit_log a
      JOIN users u ON u.id = a.actor_user_id AND u.tenant_id = a.tenant_id
     WHERE a.tenant_id = ${args.tenantId}::uuid AND a.entity_type = ${args.entityType} AND a.entity_id = ${args.entityId}::uuid
       AND a.at > now() - interval '1 day'
       AND EXISTS (SELECT 1 FROM unnest(ARRAY[${sql.join(fields.map((f) => sql`${f}::text`), sql`, `)}]) AS f(k)
                    WHERE ${value("after")} IS NOT NULL AND ${value("before")} IS DISTINCT FROM ${value("after")})
     ORDER BY a.at DESC LIMIT 1`)).rows[0] as { name: string | null } | undefined;
  return { conflicts, by: last?.name ?? null };
}

/** The column of the task's history (migration 0284) that each sheet cell is kept in. */
const TASK_FIELD: Record<string, string[]> = {
  name: ["title"], status: ["status", "meta"], reason: ["meta", "status"], priority: ["priority"],
  dueDate: ["due_at"], dueTime: ["due_at"], assigneeId: ["assignee_id"], description: ["description"],
};

/** The same for a task, naming the person from the task's own history. */
export async function findTaskSheetClash(
  tx: Tx,
  args: { tenantId: string; taskId: string; now: Record<string, string>; expected: Record<string, string> },
): Promise<SheetClash | null> {
  const conflicts = sheetConflicts(args.now, args.expected);
  if (!conflicts) return null;
  const fields = [...new Set(Object.keys(conflicts).flatMap((k) => TASK_FIELD[k] ?? [k]))];
  const last = (await tx.execute(sql`
    SELECT u.name FROM task_history h
      JOIN users u ON u.id = h.actor_user_id AND u.tenant_id = h.tenant_id
     WHERE h.tenant_id = ${args.tenantId}::uuid AND h.task_id = ${args.taskId}::uuid
       AND h.at > now() - interval '1 day'
       AND EXISTS (SELECT 1 FROM unnest(ARRAY[${sql.join(fields.map((f) => sql`${f}::text`), sql`, `)}]) AS f(k) WHERE h.changes -> f.k IS NOT NULL)
     ORDER BY h.at DESC LIMIT 1`)).rows[0] as { name: string | null } | undefined;
  return { conflicts, by: last?.name ?? null };
}

/** The 409 body the grid reads. */
export const clashBody = (c: SheetClash) => ({
  error: "Someone changed this while you were editing.",
  code: "conflict" as const,
  ...c,
});
