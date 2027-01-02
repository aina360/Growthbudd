/**
 * Does a Financial task make its Business entry by itself?
 *
 * One switch per firm, in Settings → Task templates beside Automatic tasks:
 * tenants.feature_flags.autoBusinessEntry; absent = on. Off, no NEW entry is made from a
 * task; an entry a task already has still follows it (edited, confirmed, cancelled). A row
 * set to "Business Entry" (flag taskEntryOnStatus) is a person's choice and still books.
 * SERVER-ONLY.
 */

import { sql } from "drizzle-orm";

type Tx = { execute: (q: any) => Promise<{ rows: any[] }> };

export async function autoBusinessEntryOn(tx: Tx, tenantId: string): Promise<boolean> {
  const r = await tx.execute(sql`
    SELECT coalesce(feature_flags ->> 'autoBusinessEntry', 'true') <> 'false' AS on
      FROM tenants WHERE id = ${tenantId}::uuid`);
  return (r.rows[0] as { on?: boolean } | undefined)?.on !== false;
}

export async function setAutoBusinessEntry(tx: Tx, tenantId: string, on: boolean): Promise<void> {
  await tx.execute(sql`
    UPDATE tenants
       SET feature_flags = coalesce(feature_flags, '{}'::jsonb) || jsonb_build_object('autoBusinessEntry', ${on}::boolean),
           updated_at = now()
     WHERE id = ${tenantId}::uuid`);
}
