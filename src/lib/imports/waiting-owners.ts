/**
 * Imported work waiting for its owner (2026-12-31, We Care's import from WCA CRM).
 *
 * WCA's person often has no login here on the day of the import. The record then
 * stands with the client's RM or the admin, and is written down here with the
 * owner's name. Once a login of that name is active the work becomes theirs: on
 * accepting the invite, on a username login, and nightly for a corrected name.
 *
 * A record someone has moved since stays where they put it. Two logins of one
 * name get nothing: a person decides.
 */

import { sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { waitingOwners } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { nameKey } from "./zoho/values";

type RecordType = "client" | "opportunity" | "policy" | "claim";
export type WaitingOwner = { type: RecordType; id: string; owner: string; heldBy: string | null };

/**
 * Where each record keeps its owner. A policy's and a claim's updated_at stay as
 * they are: the import reads "never edited here" from them (lib/imports/wca/run.ts).
 */
const OWNER: Array<{ type: RecordType; table: string; column: string; stamp: boolean }> = [
  { type: "client", table: "investors", column: "rm_id", stamp: true },
  { type: "opportunity", table: "client_opportunities", column: "owner_id", stamp: true },
  { type: "policy", table: "insurance_policies", column: "sold_by_user_id", stamp: false },
  { type: "claim", table: "insurance_claims", column: "rm_id", stamp: false },
];

/** Aina adds a branch after some names: "Asha Rao (Surat)". */
export const ownerKey = (v: unknown) => nameKey(String(v ?? "").replace(/\s*\([^)]*\)\s*$/, ""));

/** Writes down whose the records are. A record already written down is left as it is. */
export async function waitForOwners(tx: Tx, tenantId: string, rows: WaitingOwner[]): Promise<void> {
  const values = rows.filter((r) => ownerKey(r.owner)).map((r) => ({ tenantId, recordType: r.type, recordId: r.id, ownerName: r.owner.trim(), ownerKey: ownerKey(r.owner), heldBy: r.heldBy }));
  for (let i = 0; i < values.length; i += 500) await tx.insert(waitingOwners).values(values.slice(i, i + 500)).onConflictDoNothing();
}

/** Gives every waiting record to its owner, where that person can sign in now. Returns how many were given. */
export async function giveWaitingWork(tx: Tx, tenantId: string): Promise<number> {
  const waiting = new Set(((await tx.execute(sql`SELECT DISTINCT owner_key AS k FROM waiting_owners WHERE tenant_id = ${tenantId}::uuid AND settled_at IS NULL`)).rows as Array<{ k: string }>).map((r) => r.k));
  if (!waiting.size) return 0;
  // The name on the invite counts too: people shorten their own when they accept.
  const names = (await tx.execute(sql`
    SELECT u.id, u.name FROM users u WHERE u.tenant_id = ${tenantId}::uuid AND u.status = 'active' AND u.deleted_at IS NULL
    UNION SELECT u.id, i.name FROM users u JOIN user_invites i ON i.tenant_id = u.tenant_id AND i.accepted_user_id = u.id
     WHERE u.tenant_id = ${tenantId}::uuid AND u.status = 'active' AND u.deleted_at IS NULL AND i.name IS NOT NULL`)).rows as Array<{ id: string; name: string }>;
  const people = new Map<string, Set<string>>();
  for (const p of names) if (waiting.has(ownerKey(p.name))) (people.get(ownerKey(p.name)) ?? people.set(ownerKey(p.name), new Set()).get(ownerKey(p.name))!).add(p.id);

  let given = 0;
  for (const [key, ids] of people) {
    if (ids.size !== 1) continue;
    const [user] = ids, counts: Record<string, number> = {};
    for (const o of OWNER) {
      const table = sql.raw(o.table), column = sql.raw(o.column);
      const r = await tx.execute(sql`
        WITH moved AS (
          UPDATE ${table} t SET ${column} = ${user}::uuid${o.stamp ? sql`, updated_at = now()` : sql``}
            FROM waiting_owners w
           WHERE w.tenant_id = ${tenantId}::uuid AND w.owner_key = ${key} AND w.record_type = ${o.type} AND w.settled_at IS NULL
             AND t.id = w.record_id AND t.tenant_id = w.tenant_id AND t.${column} IS NOT DISTINCT FROM w.held_by
          RETURNING t.id
        ), done AS (
          UPDATE waiting_owners w SET settled_at = now(), given_to = CASE WHEN w.record_id IN (SELECT id FROM moved) THEN ${user}::uuid END
           WHERE w.tenant_id = ${tenantId}::uuid AND w.owner_key = ${key} AND w.record_type = ${o.type} AND w.settled_at IS NULL
        )
        SELECT count(*)::int AS n FROM moved`);
      const n = Number((r.rows[0] as { n: number }).n);
      if (n) counts[o.type] = n;
      given += n;
    }
    if (Object.keys(counts).length) await recordAudit(tx, { tenantId, actorType: "system", action: "imported_work.given_to_owner", entityType: "user", entityId: user, after: counts });
  }
  return given;
}

/** After a login is made. Never stands in the way of the login. */
export async function giveWaitingWorkAfterLogin(tenantId: string): Promise<void> {
  try {
    await withTenant(tenantId, (tx) => giveWaitingWork(tx, tenantId));
  } catch (err) {
    console.warn(`[waiting-owners] tenant ${tenantId}:`, (err as Error)?.message);
  }
}
