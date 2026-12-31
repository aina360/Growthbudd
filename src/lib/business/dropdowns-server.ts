/**
 * Reads the firm's Business Entry dropdowns (lib/business/dropdowns.ts).
 * Pass a transaction already opened with withTenant; RLS scopes it to the firm.
 */

import { asc, eq, inArray, sql } from "drizzle-orm";
import { masterValues } from "@/db/schema";
import { withTenant } from "@/db/client";
import {
  ASSOCIATE_MASTER, PLATFORM_MASTER, PRODUCT_TYPE_MASTER, isBuiltInProduct, productLabels, type DropdownRow,
} from "./dropdowns";

type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];

export async function loadBusinessDropdowns(tx: Tx): Promise<{ products: DropdownRow[]; platforms: DropdownRow[]; associates: DropdownRow[] }> {
  const rows = await tx
    .select({ type: masterValues.masterType, key: masterValues.key, label: masterValues.label, isActive: masterValues.isActive, sortOrder: masterValues.sortOrder })
    .from(masterValues)
    .where(inArray(masterValues.masterType, [PRODUCT_TYPE_MASTER, PLATFORM_MASTER, ASSOCIATE_MASTER]))
    .orderBy(asc(masterValues.sortOrder), asc(masterValues.label));
  return {
    products: rows.filter((r) => r.type === PRODUCT_TYPE_MASTER),
    platforms: rows.filter((r) => r.type === PLATFORM_MASTER),
    associates: rows.filter((r) => r.type === ASSOCIATE_MASTER),
  };
}

export async function loadProductLabels(tx: Tx): Promise<Record<string, string>> {
  return productLabels((await loadBusinessDropdowns(tx)).products);
}

export class ProductTypeError extends Error {
  status = 400;
}

/** A built-in type or one the firm added (switched off is fine: an entry may hold it). */
export async function assertProductType(tx: Tx, key: string): Promise<void> {
  if (isBuiltInProduct(key)) return;
  const rows = await tx
    .select({ key: masterValues.key })
    .from(masterValues)
    .where(eq(masterValues.masterType, PRODUCT_TYPE_MASTER));
  if (!rows.some((r) => r.key === key)) throw new ProductTypeError("Choose a product type from the list.");
}

/** How many business entries are filed under a product type (to refuse deleting one in use). */
export async function entriesWithProduct(tx: Tx, key: string): Promise<number> {
  const r = await tx.execute(sql`SELECT count(*)::int AS n FROM business_entries WHERE product_type = ${key}`);
  return Number((r.rows[0] as { n?: number } | undefined)?.n ?? 0);
}
