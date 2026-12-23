/**
 * The two passes a registrar import needs to keep a sole proprietorship on its
 * own record (lib/investors/business-record).
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { BUSINESS_TYPE } from "@/lib/investors/business-record";
import { recomputeInvestorsAum } from "@/lib/finance/aum-persist";
import { refreshActiveSipAmount } from "@/lib/metrics/sip";

const chunk = <T,>(arr: T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
};
const list = (values: string[]) => sql.join(values.map((v) => sql`${v}`), sql`, `);
const ids = (values: string[]) => sql.join(values.map((v) => sql`${v}::uuid`), sql`, `);

/**
 * PAN → a record that is already the business's but still holds the PAN slot:
 * typed "Sole proprietorship" and holding no folio other than the business's.
 * It gives up the slot, so the owner gets a record of their own. A record that
 * holds anything else is left to be the owner's.
 *
 * `folios` is PAN → the folio numbers this file files under the business.
 */
export async function adoptBusinessRecords(
  tx: Tx,
  tenantId: string,
  folios: Map<string, Set<string>>,
  opts: { write: boolean },
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const part of chunk([...folios.keys()], 500)) {
    const rows = (await tx.execute(sql`
      SELECT i.id::text AS id, upper(i.pan) AS pan,
             ARRAY(SELECT f.folio_number FROM folios f WHERE f.investor_id = i.id) AS held
        FROM investors i
       WHERE i.tenant_id = ${tenantId}::uuid AND upper(i.pan) IN (${list(part)})
         AND i.investor_category = ${BUSINESS_TYPE}
         AND i.deleted_at IS NULL AND i.merged_into_id IS NULL
       ORDER BY i.created_at
    `)).rows as Array<{ id: string; pan: string; held: string[] | null }>;
    for (const r of rows) {
      const mine = folios.get(r.pan);
      if (!mine || out.has(r.pan) || !(r.held ?? []).every((n) => mine.has(n))) continue;
      out.set(r.pan, r.id);
    }
  }
  if (opts.write && out.size) {
    await tx.execute(sql`
      UPDATE investors SET dedup_pan = false, updated_at = now()
       WHERE tenant_id = ${tenantId}::uuid AND id IN (${ids([...out.values()])})
    `);
  }
  return out;
}

/**
 * History that names a folio only by its NUMBER (a SIP filed before the folio
 * arrived) sits on the owner's record although the folio is now the business's:
 * move it, and re-total both records.
 */
export async function moveFoliolessHistory(
  tx: Tx,
  tenantId: string,
  businessIds: string[],
  /** Records that may have given folios up, re-totalled with the rest. */
  others: string[],
): Promise<void> {
  const touched = new Set<string>([...businessIds, ...others]);
  for (const part of chunk(businessIds, 500)) {
    // The owner: any other live record on the same PAN. Only where the number is
    // held by this business alone (folio numbers repeat across fund houses).
    for (const table of ["sips", "transactions"] as const) {
      const t = sql.raw(table);
      const rows = (await tx.execute(sql`
        WITH mine AS (
          SELECT f.folio_number, b.id AS business_id, o.id AS owner_id
            FROM investors b
            JOIN folios f ON f.investor_id = b.id
            JOIN investors o ON o.tenant_id = b.tenant_id AND o.pan = b.pan AND o.id <> b.id
                            AND COALESCE(o.investor_category, '') <> ${BUSINESS_TYPE}
           WHERE b.tenant_id = ${tenantId}::uuid AND b.id IN (${ids(part)})
             AND NOT EXISTS (SELECT 1 FROM folios x WHERE x.tenant_id = b.tenant_id
                              AND x.folio_number = f.folio_number AND x.investor_id <> b.id)
        )
        UPDATE ${t} h SET investor_id = mine.business_id, updated_at = now()
          FROM mine
         WHERE h.tenant_id = ${tenantId}::uuid AND h.folio_id IS NULL
           AND h.investor_id = mine.owner_id AND h.folio_number = mine.folio_number
        RETURNING mine.owner_id::text AS owner_id
      `)).rows as Array<{ owner_id: string }>;
      for (const r of rows) touched.add(r.owner_id);
    }
    // A rejection follows its transaction.
    await tx.execute(sql`
      UPDATE sip_rejections r SET investor_id = t.investor_id
        FROM transactions t
       WHERE r.tenant_id = ${tenantId}::uuid AND t.tenant_id = r.tenant_id AND r.transaction_id = t.id
         AND t.investor_id IN (${ids(part)}) AND r.investor_id <> t.investor_id
    `);
  }
  await recomputeInvestorsAum(tx, [...touched]);
  await refreshActiveSipAmount(tx, { tenantId, investorIds: [...touched] });
}
