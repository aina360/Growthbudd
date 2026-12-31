/**
 * The Business Entry dropdowns a firm edits under Settings → Dropdown
 * options (master_values): Product type, Platform and Associate Name. Pure, so pages, the form
 * and the settings API share it.
 *
 * A product type's KEY is stored on the entry, and the built-in keys carry their
 * own behaviour (scheme search, transaction types, RTA check). A type the firm
 * adds behaves like "Other". A platform is stored by its NAME, so renaming one
 * leaves entries already saved as they were.
 */

import type { PRODUCT_TYPES } from "@/db/schema/business_entries";

export const PRODUCT_TYPE_MASTER = "business_product_type";
export const PLATFORM_MASTER = "business_platform";
export const ASSOCIATE_MASTER = "business_associate";
export const isBusinessMaster = (type: string): boolean => type === PRODUCT_TYPE_MASTER || type === PLATFORM_MASTER || type === ASSOCIATE_MASTER;

export const BUILT_IN_PRODUCT_LABELS: Record<(typeof PRODUCT_TYPES)[number], string> = {
  mutual_fund: "Mutual Fund", direct_equity: "Direct Equity / Demat", pms: "PMS", aif: "AIF", sif: "SIF",
  bond: "Bond", ncd: "NCD", p2p: "P2P", las: "LAS", other: "Other",
};

export const DEFAULT_PLATFORMS = [
  "Physical", "NJ", "Motilal Oswal", "Piper Serica", "Anand Rathi", "Phillip Capital", "Advisorkhoj", "AK Capital",
  "Omni Science", "BSE Star MF", "MFU",
];

export type DropdownRow = { key: string; label: string; isActive: boolean | null; sortOrder: number | null };
export type DropdownOption = { value: string; label: string };

export const isBuiltInProduct = (key: string): boolean => Object.prototype.hasOwnProperty.call(BUILT_IN_PRODUCT_LABELS, key);

/** The stored key for a name the firm typed; "" when it has no letters or digits to make one of. */
export function slugKey(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80);
}

const byOrder = <T extends { order: number; label: string }>(a: T, b: T) => a.order - b.order || a.label.localeCompare(b.label);

/** Every product type, built-in and added, switched off or not. */
function allProducts(rows: DropdownRow[]) {
  const saved = new Map(rows.map((r) => [r.key, r]));
  const builtIn = Object.entries(BUILT_IN_PRODUCT_LABELS).map(([key, label], i) => {
    const r = saved.get(key);
    return { value: key, label: r?.label ?? label, active: r?.isActive ?? true, order: r?.sortOrder || i + 1 };
  });
  const added = rows
    .filter((r) => !isBuiltInProduct(r.key))
    .map((r) => ({ value: r.key, label: r.label, active: r.isActive ?? true, order: r.sortOrder ?? 100 }));
  return [...builtIn, ...added].sort(byOrder);
}

/** Key → name, for lists, reports and filters (switched-off types included: old entries hold them). */
export function productLabels(rows: DropdownRow[]): Record<string, string> {
  return Object.fromEntries(allProducts(rows).map((p) => [p.value, p.label]));
}

/** The form's choices: the types switched on, plus the one the entry already holds. */
export function productOptions(rows: DropdownRow[], current?: string | null): DropdownOption[] {
  const all = allProducts(rows);
  const on = all.filter((p) => p.active || p.value === current);
  return (on.length ? on : all).map(({ value, label }) => ({ value, label }));
}

/** The platform names to offer, plus the one the entry already holds (typed before this list existed, or since removed). */
export function platformOptions(rows: DropdownRow[], current?: string | null): string[] {
  const names = rows.length
    ? rows.filter((r) => r.isActive !== false).map((r) => ({ label: r.label, order: r.sortOrder ?? 100 })).sort(byOrder).map((r) => r.label)
    : [...DEFAULT_PLATFORMS];
  return current && !names.includes(current) ? [...names, current] : names;
}

/** The associate names to offer, plus the one the entry already holds. A platform list's defaults do not apply: none typed, none offered. */
export function associateOptions(rows: DropdownRow[], current?: string | null): string[] {
  const names = rows.filter((r) => r.isActive !== false).map((r) => ({ label: r.label, order: r.sortOrder ?? 100 })).sort(byOrder).map((r) => r.label);
  return current && !names.includes(current) ? [...names, current] : names;
}
