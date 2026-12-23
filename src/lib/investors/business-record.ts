/**
 * A sole proprietorship and its owner are TWO clients on ONE PAN (the firm's
 * rule of 2026-12-23): the business's folios, transactions and SIPs stay on its
 * own record, the owner's on theirs, and nothing merges the two by itself.
 *
 * The business's record is a client of type "Sole proprietorship" that does not
 * hold the PAN slot (`dedup_pan` false), so the owner's record keeps the one
 * unique slot and everything that looks a client up by a bare PAN finds the
 * owner.
 */
import { sql } from "drizzle-orm";

export const BUSINESS_TYPE = "sole_proprietor";

export const isBusinessType = (type: string | null | undefined): boolean => type === BUSINESS_TYPE;

type PanAndType = { pan?: string | null; type?: string | null };

/** Same PAN, one the business and one not: never merged, never offered as duplicates. */
export function keptApart(a: PanAndType, b: PanAndType): boolean {
  const pa = String(a.pan ?? "").trim().toUpperCase();
  return !!pa && pa === String(b.pan ?? "").trim().toUpperCase() && isBusinessType(a.type) !== isBusinessType(b.type);
}

/** SQL: is the row under `alias` a sole proprietorship's own record? */
export const businessRecordSql = (alias: string) =>
  sql.raw(`(COALESCE(${alias}.investor_category, '') = '${BUSINESS_TYPE}' AND NOT ${alias}.dedup_pan)`);
