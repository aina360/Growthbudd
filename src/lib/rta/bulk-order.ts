/**
 * The order a batch of RTA files is queued in (pure; used by the bulk uploader).
 *
 * The importer reads one file at a time, in the order they were queued, so the order a person drops 40 files
 * in must not decide the outcome:
 *
 *  1. Masters and holdings first — they create the clients and folios that every other file refers to. A SIP
 *     register queued before its folio master leaves rows "waiting for the folio master".
 *  2. Then AUM, transactions, the SIP register and rejections — the files that fill in what the master created.
 *  3. Within a kind, OLDEST first. A SIP register, an AUM statement and a mandate status are snapshots: the one
 *     processed last is the one the book keeps, so the newest must come last. `lastModified` is the file's own
 *     date on the person's disk (a downloaded report keeps the day it was made).
 */

const KIND_ORDER = [
  "folio_master_dump",
  "cas_holdings",
  "monthly_aum_statement",
  "daily_transaction_feed",
  "monthly_sip_book",
  "sip_rejection_report",
];

export type OrderItem = { name: string; kind: string | null; lastModified: number };

const rank = (kind: string | null): number => {
  const i = kind ? KIND_ORDER.indexOf(kind) : -1;
  return i === -1 ? KIND_ORDER.length : i;
};

/** A new array, in the order the files should be queued. */
export function uploadOrder<T extends OrderItem>(items: readonly T[]): T[] {
  return [...items].sort(
    (a, b) => rank(a.kind) - rank(b.kind) || a.lastModified - b.lastModified || a.name.localeCompare(b.name),
  );
}

/** A summary of a finished batch, in the words the dialog shows. */
export type BatchTally = { imported: number; partly: number; refused: number; failed: number; waiting: number };

export function tallyBatch(statuses: ReadonlyArray<string | null | undefined>): BatchTally {
  const t: BatchTally = { imported: 0, partly: 0, refused: 0, failed: 0, waiting: 0 };
  for (const s of statuses) {
    if (s === "completed") t.imported++;
    else if (s === "partial") t.partly++;
    else if (s === "rejected") t.refused++;
    else if (s === "failed") t.failed++;
    else t.waiting++;
  }
  return t;
}
