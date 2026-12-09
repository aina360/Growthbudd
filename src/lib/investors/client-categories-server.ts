/**
 * Loads the firm's client categories (master_values, type client_category).
 * Pass a transaction already opened with withTenant; RLS scopes it to the firm.
 */

import { asc, eq, sql } from "drizzle-orm";
import { masterValues } from "@/db/schema";
import { withTenant } from "@/db/client";
import { categoryCode, categoryKeys, categoryLabels, categoryOptions, type CategoryRow, type CategoryOption } from "./client-categories";

type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];

export async function loadCategoryRows(tx: Tx): Promise<CategoryRow[]> {
  const rows = await tx
    .select({ key: masterValues.key, label: masterValues.label, isActive: masterValues.isActive, sortOrder: masterValues.sortOrder })
    .from(masterValues)
    .where(eq(masterValues.masterType, "client_category"))
    .orderBy(asc(masterValues.sortOrder), asc(masterValues.key));
  return rows as CategoryRow[];
}

/** Names and the picker's choices, in one read. */
export async function loadClientCategories(
  tx: Tx,
  current?: string | null,
): Promise<{ labels: Record<string, string>; options: CategoryOption[] }> {
  const rows = await loadCategoryRows(tx);
  return { labels: categoryLabels(rows), options: categoryOptions(rows, current) };
}

export class CategoryError extends Error {
  status = 400;
}

/**
 * The code to store for a category someone chose or imported, or a CategoryError
 * naming the valid ones. A category the firm switched off is still accepted (it
 * may be what a client already holds); one it does not have is not.
 */
export async function resolveCategory(tx: Tx, value: unknown): Promise<string> {
  const code = categoryCode(value);
  const keys = categoryKeys(await loadCategoryRows(tx));
  if (!code || !keys.includes(code)) throw new CategoryError(`Choose a client category from the list (${keys.join(", ")}).`);
  return code;
}

/** How many live clients hold a category (to refuse deleting one in use). */
export async function clientsInCategory(tx: Tx, code: string): Promise<number> {
  const r = await tx.execute(sql`SELECT count(*)::int AS n FROM investors WHERE upper(btrim(client_category)) = ${code}`);
  return Number((r.rows[0] as { n?: number } | undefined)?.n ?? 0);
}
