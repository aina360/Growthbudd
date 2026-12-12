/**
 * SIP instalments that bounced, for the SIP Book (flag sipBookRejections).
 *
 * The registrar's rejection names a folio, an amount and a scheme, never the
 * SIP: none of Investment Options' 76 rejections was tied to one, so a bounced
 * SIP looked healthy in the book. It is matched here: the CRM's own link, else
 * the same client and folio with the same amount or the same scheme. A bounce
 * whose SIP is not in the book is listed too, and says so.
 */
import { sql, type SQL } from "drizzle-orm";
import { indiaToday } from "@/lib/sips/next-due";

export const SIP_BOOK_REJECTIONS_FLAG = "sipBookRejections";
export const SIP_BOOK_REJECTION_DAYS = 60;

export type BookRejection = {
  id: string; investorId: string | null; client: string; date: string; amount: number;
  scheme: string | null; folio: string | null; reason: string | null; recovery: string; sipId: string | null;
};

/** `visible` limits the clients, over alias `i`. Newest first. */
export async function loadBookRejections(tx: any, tenantId: string, visible: SQL): Promise<BookRejection[]> {
  const key = (c: string) => sql.raw(`regexp_replace(upper(COALESCE(${c}, '')), '[^A-Z0-9]', '', 'g')`);
  const rows = (await tx.execute(sql`
    SELECT r.id, r.investor_id, i.name AS client, to_char(r.rejection_date, 'YYYY-MM-DD') AS d, r.rejection_amount::float8 AS amount,
           r.scheme_name, r.folio_number, r.rejection_reason, r.recovery_status, m.id AS sip_id
      FROM sip_rejections r
      JOIN investors i ON i.id = r.investor_id
      LEFT JOIN LATERAL (
        SELECT s.id FROM sips s
         WHERE s.tenant_id = ${tenantId}::uuid AND s.investor_id = r.investor_id
           AND (s.id = r.sip_id OR r.dedup_key = 'sip:' || s.id::text
                OR (${key("s.folio_number")} = ${key("r.folio_number")} AND ${key("r.folio_number")} <> ''
                    AND (abs(COALESCE(s.amount, 0) - COALESCE(r.rejection_amount, 0)) < 1 OR ${key("s.scheme_name")} = ${key("r.scheme_name")})))
         ORDER BY (s.id = r.sip_id) DESC NULLS LAST, (s.status = 'active') DESC, s.start_date DESC NULLS LAST
         LIMIT 1
      ) m ON TRUE
     WHERE r.tenant_id = ${tenantId}::uuid AND i.deleted_at IS NULL
       AND r.rejection_date >= ${indiaToday()}::date - ${SIP_BOOK_REJECTION_DAYS}::int AND ${visible}
     ORDER BY r.rejection_date DESC, i.name
     LIMIT 500
  `)).rows as any[];
  return rows.map((r) => ({
    id: String(r.id), investorId: r.investor_id ? String(r.investor_id) : null, client: r.client ?? "—", date: r.d, amount: Number(r.amount ?? 0),
    scheme: r.scheme_name, folio: r.folio_number, reason: r.rejection_reason, recovery: r.recovery_status, sipId: r.sip_id ? String(r.sip_id) : null,
  }));
}
