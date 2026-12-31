/**
 * Every file a firm's RTA mailbox received — imported or not (2026-12-02, Attitude Financial).
 *
 * The RTA File Imports page used to carry a card of "received by mail but not imported" (30 rows, last 14
 * days): a long list of registrar links and mail subjects above the imports table, and only the failures —
 * nobody could see the whole picture. This is the whole picture, on its own page: one row per attachment or
 * link the mailbox poller looked at (`rta_inbound_messages.attachments`), with what became of it.
 *
 * A mail with NO attachment entry (a registrar's "report ready" notice with no file and no usable link) gets one
 * row of its own, so it is not invisible either. Forwarding-confirmation mails carry no data and are left out.
 * Read-only; the tenant's own rows only (RLS on rta_inbound_messages).
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";

export const RECEIVED_DAY_CHOICES = [7, 14, 30, 90] as const;
export type ReceivedDays = (typeof RECEIVED_DAY_CHOICES)[number];
export const RECEIVED_PAGE_SIZE = 50;

export type ReceivedState = "imported" | "duplicate" | "not_recognised" | "failed" | "no_file";
export type ReceivedShow = "all" | "imported" | "not_imported";
export type ReceivedSource = "all" | "cams" | "kfintech";

export type ReceivedRow = {
  receivedAt: string | null;
  source: "cams" | "kfintech" | null;
  subject: string | null;
  /** File name, or the link the poller tried to download. Null for a mail with no entry at all. */
  filename: string | null;
  isLink: boolean;
  kind: string | null;
  state: ReceivedState;
  reason: string | null;
  importId: string | null;
};

export type ReceivedMail = {
  rows: ReceivedRow[];
  total: number;
  /** Counts over the same window and registrar filter, whatever `show` is. */
  counts: { all: number; imported: number; notImported: number };
  page: number;
  totalPages: number;
};

export function parseDays(v: string | undefined): ReceivedDays {
  const n = Number(v);
  return (RECEIVED_DAY_CHOICES as readonly number[]).includes(n) ? (n as ReceivedDays) : 30;
}
export const parseShow = (v: string | undefined): ReceivedShow => (v === "imported" || v === "not_imported" ? v : "all");
export const parseSource = (v: string | undefined): ReceivedSource => (v === "cams" || v === "kfintech" ? v : "all");

/** What a row means to the person reading it, in one short phrase. */
export const STATE_LABEL: Record<ReceivedState, string> = {
  imported: "Imported",
  duplicate: "Already imported",
  not_recognised: "Not imported — report not recognised",
  failed: "Not imported — could not be fetched or stored",
  no_file: "Not imported — mail had no file",
};

export const isImportedState = (s: ReceivedState) => s === "imported" || s === "duplicate";

/**
 * The rows of one page. The base CTE is the single definition of "a thing the mailbox received"; the counts and
 * the page both read it, so the tabs add up to the list.
 */
export async function loadReceivedMail(
  tx: Tx,
  opts: { days: ReceivedDays; show: ReceivedShow; source: ReceivedSource; page: number; size?: number },
): Promise<ReceivedMail> {
  const page = Math.max(1, Math.floor(opts.page) || 1);
  const size = opts.size ?? RECEIVED_PAGE_SIZE;
  const base = sql`
    WITH att AS (
      SELECT m.id AS mail_id, m.received_at, m.created_at, m.subject,
             COALESCE(a->>'source',
                      CASE WHEN m.from_address ~* 'kfintech|karvy' THEN 'kfintech'
                           WHEN m.from_address ~* 'cams' THEN 'cams' END) AS source,
             a->>'filename' AS filename, a->>'kind' AS kind, a->>'reason' AS reason, a->>'importId' AS import_id,
             CASE a->>'outcome'
               WHEN 'queued' THEN 'imported'
               WHEN 'duplicate' THEN 'duplicate'
               WHEN 'unrecognised' THEN 'not_recognised'
               ELSE 'failed' END AS state
        FROM rta_inbound_messages m
        CROSS JOIN LATERAL jsonb_array_elements(COALESCE(m.attachments, '[]'::jsonb)) a
       WHERE m.created_at > now() - make_interval(days => ${opts.days}::int)
         AND m.outcome NOT IN ('confirmation', 'unroutable')
      UNION ALL
      SELECT m.id, m.received_at, m.created_at, m.subject,
             CASE WHEN m.from_address ~* 'kfintech|karvy' THEN 'kfintech' WHEN m.from_address ~* 'cams' THEN 'cams' END,
             NULL, NULL, m.reason, NULL,
             CASE WHEN m.outcome = 'error' THEN 'failed' ELSE 'no_file' END
        FROM rta_inbound_messages m
       WHERE m.created_at > now() - make_interval(days => ${opts.days}::int)
         AND m.outcome IN ('no_attachment', 'error')
         AND jsonb_array_length(COALESCE(m.attachments, '[]'::jsonb)) = 0
    ),
    scoped AS (
      SELECT * FROM att WHERE (${opts.source}::text = 'all' OR source = ${opts.source}::text)
    )`;

  const c = (
    await tx.execute(sql`${base}
      SELECT count(*)::int AS n_all,
             count(*) FILTER (WHERE state IN ('imported', 'duplicate'))::int AS n_imported
        FROM scoped`)
  ).rows[0] as { n_all: number; n_imported: number };
  const nAll = Number(c?.n_all ?? 0);
  const nImported = Number(c?.n_imported ?? 0);
  const total = opts.show === "imported" ? nImported : opts.show === "not_imported" ? nAll - nImported : nAll;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const safePage = Math.min(page, totalPages);

  const stateFilter =
    opts.show === "imported"
      ? sql`state IN ('imported', 'duplicate')`
      : opts.show === "not_imported"
        ? sql`state NOT IN ('imported', 'duplicate')`
        : sql`true`;

  const rows = (
    await tx.execute(sql`${base}
      SELECT received_at::text AS received_at, source, subject, filename, kind, state, reason, import_id
        FROM scoped
       WHERE ${stateFilter}
       ORDER BY created_at DESC, filename NULLS LAST
       LIMIT ${size} OFFSET ${(safePage - 1) * size}`)
  ).rows as Array<Record<string, string | null>>;

  return {
    rows: rows.map((r) => ({
      receivedAt: r.received_at,
      source: r.source === "cams" || r.source === "kfintech" ? r.source : null,
      subject: r.subject,
      filename: r.filename,
      isLink: /^https?:\/\//i.test(r.filename ?? ""),
      kind: r.kind,
      state: r.state as ReceivedState,
      reason: r.reason,
      importId: r.import_id,
    })),
    total,
    counts: { all: nAll, imported: nImported, notImported: nAll - nImported },
    page: safePage,
    totalPages,
  };
}

/** The host of a link, or the text itself when it is not a URL. Never throws. */
export function linkHost(link: string): string {
  try {
    return new URL(link).hostname;
  } catch {
    return link.slice(0, 60);
  }
}
