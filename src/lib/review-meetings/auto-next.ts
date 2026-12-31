/**
 * Does completing a review book the client's next one by itself?
 *
 * One switch per firm, in Settings → Task templates beside Automatic tasks:
 * tenants.feature_flags.autoNextReview; absent = on. Off, the client's next
 * review date still moves on, so the client turns up as due when it comes;
 * only the meeting is left for a person to book.
 */

import { sql } from "drizzle-orm";

type Tx = { execute: (q: any) => Promise<{ rows: any[] }> };

export async function autoNextReviewOn(tx: Tx, tenantId: string): Promise<boolean> {
  const r = await tx.execute(sql`
    SELECT coalesce(feature_flags ->> 'autoNextReview', 'true') <> 'false' AS on
      FROM tenants WHERE id = ${tenantId}::uuid`);
  return (r.rows[0] as { on?: boolean } | undefined)?.on !== false;
}

export async function setAutoNextReview(tx: Tx, tenantId: string, on: boolean): Promise<void> {
  await tx.execute(sql`
    UPDATE tenants
       SET feature_flags = coalesce(feature_flags, '{}'::jsonb) || jsonb_build_object('autoNextReview', ${on}::boolean),
           updated_at = now()
     WHERE id = ${tenantId}::uuid`);
}
