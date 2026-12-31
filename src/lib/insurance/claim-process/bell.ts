/** The bell for a new claim and a settled one: its owner and the client's RM, never whoever did it. */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { formatMoneyFull } from "@/lib/format";
import { createNotification } from "@/lib/notifications/create";

export async function ringClaim(tx: Tx, tenantId: string, actorId: string, claimId: string, what: "new" | "settled"): Promise<number> {
  const rows = (await tx.execute(sql`
    SELECT u.id, c.proposer_name AS name, c.insurer, c.claimed_amount::float8 AS claimed, c.settled_amount::float8 AS settled
      FROM insurance_claims c LEFT JOIN investors i ON i.id = c.investor_id AND i.tenant_id = c.tenant_id
      JOIN users u ON u.tenant_id = c.tenant_id AND u.id IN (c.rm_id, i.rm_id) AND u.status = 'active' AND u.deleted_at IS NULL
     WHERE c.id = ${claimId}::uuid AND c.tenant_id = ${tenantId}::uuid AND u.id <> ${actorId}::uuid`)).rows as Array<{ id: string; name: string; insurer: string | null; claimed: number; settled: number }>;
  for (const r of rows) {
    const amount = what === "new" ? r.claimed : r.settled;
    await createNotification(tx, {
      tenantId, userId: r.id, kind: `insurance_claim.${what}`, severity: "info", title: `${what === "new" ? "New claim" : "Claim settled"}: ${r.name}`,
      body: [r.insurer, amount > 0 ? formatMoneyFull(amount) : ""].filter(Boolean).join(", "), linkUrl: `/dashboard/insurance-claims/${claimId}`,
    });
  }
  return rows.length;
}
