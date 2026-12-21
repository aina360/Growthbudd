/**
 * The RTA import history with the filters the firm's old back office had
 * (registrar, file type, a date range, search), paged. SERVER-ONLY.
 *
 * The date range is the day the file reached the CRM — by mail, when the mail
 * arrived; by hand, when it was uploaded — read as an India date.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { ReportGroup } from "@/lib/rta/report-codes";

export type HistoryFilters = {
  registrar: "all" | "cams" | "kfintech";
  group: "all" | ReportGroup;
  from: string; // yyyy-mm-dd
  to: string;
  q: string;
  page: number;
  per: number;
};

export const PER_PAGE = [20, 50, 100] as const;

/** Kinds read as each file-type group (the Upload tab's four tabs). */
export const GROUP_KINDS: Record<ReportGroup, string[]> = {
  transaction: ["daily_transaction_feed"],
  folio: ["folio_master_dump", "monthly_aum_statement", "cas_holdings"],
  sip: ["monthly_sip_book", "sip_rejection_report"],
  other: ["redemption_report", "nach_mandate_status", "monthly_brokerage"],
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function istToday(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

export function parseHistoryFilters(sp: Record<string, string | undefined>): HistoryFilters {
  const today = istToday();
  const monthAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 30 * 86400_000).toISOString().slice(0, 10);
  let from = ISO.test(sp.from ?? "") ? sp.from! : monthAgo;
  let to = ISO.test(sp.to ?? "") ? sp.to! : today;
  if (from > to) [from, to] = [to, from];
  const per = PER_PAGE.includes(Number(sp.per) as (typeof PER_PAGE)[number]) ? Number(sp.per) : 20;
  return {
    registrar: sp.reg === "cams" || sp.reg === "kfintech" ? sp.reg : "all",
    group: sp.type === "transaction" || sp.type === "folio" || sp.type === "sip" || sp.type === "other" ? sp.type : "all",
    from,
    to,
    q: (sp.q ?? "").trim().slice(0, 80),
    page: Math.max(1, Math.min(10_000, Math.floor(Number(sp.page) || 1))),
    per,
  };
}

export async function loadImportHistory(tx: Tx, f: HistoryFilters) {
  const kinds = f.group === "all" ? null : GROUP_KINDS[f.group];
  const like = f.q ? `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const where = sql`
    rfi.deleted_at IS NULL
    AND (COALESCE(rfi.mail_received_at, rfi.created_at) AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${f.from}::date AND ${f.to}::date
    ${f.registrar === "all" ? sql`` : sql`AND rfi.source = ${f.registrar}`}
    ${kinds ? sql`AND rfi.kind IN (${sql.join(kinds.map((k) => sql`${k}`), sql`, `)})` : sql``}
    ${like
      ? sql`AND (rfi.file_name ILIKE ${like} OR rfi.mail_reference ILIKE ${like} OR rfi.mail_from ILIKE ${like} OR rfi.arn ILIKE ${like} OR u.name ILIKE ${like})`
      : sql``}`;

  const count = await tx.execute(sql`
    SELECT count(*)::int AS n FROM rta_file_imports rfi LEFT JOIN users u ON u.id = rfi.uploaded_by WHERE ${where}`);
  const total = Number((count.rows[0] as { n: number } | undefined)?.n ?? 0);

  const rows = await tx.execute(sql`
    SELECT
      rfi.id, rfi.source, rfi.kind, rfi.period_start, rfi.period_end,
      rfi.file_name, rfi.status, rfi.rows_total, rfi.rows_imported,
      rfi.rows_skipped, rfi.rows_failed, rfi.created_at, rfi.parsed_at, rfi.remarks,
      (rfi.file_key IS NOT NULL AND rfi.file_key <> '') AS has_file,
      rfi.mail_received_at, rfi.mail_from, rfi.mail_reference, rfi.arn,
      CASE WHEN rfi.kind = 'monthly_sip_book' THEN
        NULLIF(CONCAT_WS(' ',
          CASE WHEN rfi.errors->0->>'row' = '0' THEN rfi.errors->0->>'reason' END,
          CASE WHEN rfi.errors->1->>'row' = '0' THEN rfi.errors->1->>'reason' END), '')
      END AS note,
      u.name AS uploaded_by_name
    FROM rta_file_imports rfi
    LEFT JOIN users u ON u.id = rfi.uploaded_by
    WHERE ${where}
    ORDER BY COALESCE(rfi.mail_received_at, rfi.created_at) DESC, rfi.created_at DESC
    LIMIT ${f.per} OFFSET ${(f.page - 1) * f.per}`);

  return { total, rows: rows.rows };
}

/** Per registrar, what the mailbox has brought: for the Subscription details box. */
export async function loadMailSubscriptions(tx: Tx) {
  const r = await tx.execute(sql`
    SELECT source,
           max(COALESCE(mail_received_at, created_at)) AS last_at,
           count(*) FILTER (WHERE created_at > now() - interval '30 days')::int AS files_30d,
           array_remove(array_agg(DISTINCT arn), NULL) AS arns,
           array_remove(array_agg(DISTINCT mail_from), NULL) AS mailboxes
      FROM rta_file_imports
     WHERE deleted_at IS NULL
       AND (mail_received_at IS NOT NULL OR remarks ILIKE 'Auto-imported%')
       AND source IN ('cams', 'kfintech')
     GROUP BY source`);
  return r.rows as Array<{ source: string; last_at: string | null; files_30d: number; arns: string[]; mailboxes: string[] }>;
}
