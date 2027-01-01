/**
 * Who a task's request rows may be for. Every row is for the task's client or a
 * member of that client's family, one the caller can open; names come from the
 * record, never the browser. Where the firm allows it, a lead instead
 * (lib/tasks/lead-requests). SERVER-ONLY.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { investorScopeSql } from "@/lib/investors/access";
import { leadScopeSql } from "@/lib/leads/access";
import { REQUEST_TYPE_BY_KEY } from "./request-types";

type Row = { investorId: string; investorName: string; requestKey: string };
const bad = (message: string) => Object.assign(new Error(message), { status: 400 });

/**
 * Checks the rows and writes each one's name on it. `kept` are the rows the task
 * already holds: the people on them stay allowed for somebody working on the
 * task who cannot open that client themselves.
 */
export async function nameRequestLines(
  tx: Tx,
  session: SessionUser,
  clientId: string | null | undefined,
  lines: Row[],
  kept: Array<Partial<Row>> = [],
  /** The task's lead, where it has no client and the firm's requests may be for one. */
  leadId?: string | null,
): Promise<void> {
  if (!clientId && !leadId) throw bad("pick the client these requests are for");
  if (lines.some((l) => !REQUEST_TYPE_BY_KEY[l.requestKey])) throw bad("unknown request type");
  if (!clientId) {
    if (lines.some((l) => l.investorId)) throw bad("these requests are for the lead");
    const [lead] = (await tx.execute(sql`
      SELECT l.name FROM leads l
       WHERE l.tenant_id = ${session.tenantId}::uuid AND l.id = ${leadId}::uuid AND ${leadScopeSql(session, "l")}`)).rows as Array<{ name: string }>;
    const name = lead?.name ?? kept.find((l) => !l.investorId && l.investorName)?.investorName;
    if (!name) throw bad("pick a lead you can open");
    for (const l of lines) l.investorName = name;
    return;
  }
  const names = new Map(kept.filter((l) => l.investorId && l.investorName).map((l) => [l.investorId!, l.investorName!]));
  const ids = [...new Set([clientId, ...lines.map((l) => l.investorId).filter(Boolean)])];
  const scope = await investorScopeSql(tx, session, "i");
  const ok = (
    await tx.execute(sql`
      SELECT i.id, i.name FROM investors i
       WHERE i.tenant_id = ${session.tenantId}::uuid
         AND i.id IN (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})
         AND i.deleted_at IS NULL AND i.merged_into_id IS NULL
         AND ${scope}
         AND (i.id = ${clientId}::uuid
              OR i.family_id = (SELECT m.family_id FROM investors m WHERE m.id = ${clientId}::uuid AND m.tenant_id = ${session.tenantId}::uuid))`)
  ).rows as Array<{ id: string; name: string }>;
  for (const r of ok) names.set(r.id, r.name);
  if (!names.has(clientId) || lines.some((l) => !names.has(l.investorId))) throw bad("a row is for someone outside this client's family");
  for (const l of lines) l.investorName = names.get(l.investorId)!;
}
