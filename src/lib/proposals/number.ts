import { sql } from "drizzle-orm";

/** Generate the next PROP-YYYY-#### identifier for this tenant (RLS scopes the read). */
export async function nextProposalNumber(tx: any) {
  const year = new Date().getFullYear();
  const r = await tx.execute(sql`
    SELECT COALESCE(MAX(
      CASE WHEN proposal_number ~ ('^PROP-' || ${year}::text || '-[0-9]+$')
           THEN CAST(SUBSTRING(proposal_number FROM 11) AS INTEGER)
           ELSE 0
      END
    ), 0)::int AS max_n
    FROM proposals
  `);
  const n = (r.rows[0] as any)?.max_n ?? 0;
  return `PROP-${year}-${String(n + 1).padStart(4, "0")}`;
}
