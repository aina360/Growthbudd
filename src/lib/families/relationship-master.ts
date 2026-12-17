/**
 * Settings → Dropdown options → Family Relationships. SERVER-ONLY.
 *
 * It edits the SAME list every family picker reads (family_relationship_types,
 * lib/families/master). It used to save into master_values, which the Families
 * module never looked at, so nothing added or switched off there showed up.
 */

import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { familyRelationshipTypes } from "@/db/schema";
import { loadRelationshipTypes, materializeRelationshipDefaults } from "@/lib/families/master";
import { HEAD_ROLE } from "@/lib/families/roles";

export const RELATIONSHIP_MASTER = "relationship";

/** A refusal in words, with the HTTP status it goes out under. */
export type Refusal = { error: string; status: number };

const BAD_NAME: Refusal = { error: "Give it a name of 2 to 60 characters.", status: 400 };
const NOT_FOUND: Refusal = { error: "That relationship is no longer in the list.", status: 404 };
const HEAD_STAYS: Refusal = { error: "Self / Head marks the head of a family, so it stays in the list.", status: 400 };

const cleanName = (label: unknown): string | null => {
  const s = typeof label === "string" ? label.trim() : "";
  return s.length >= 2 && s.length <= 60 ? s : null;
};

const rowOf = (tenantId: string, key: string) => and(eq(familyRelationshipTypes.tenantId, tenantId), eq(familyRelationshipTypes.key, key));

/** The list in the shape the Dropdown options editor draws, switched-off entries included. */
export async function relationshipMasterValues(tx: Tx, tenantId: string) {
  const types = await loadRelationshipTypes(tx, tenantId, { includeInactive: true });
  return types.map((t) => ({
    id: t.id ?? t.key,
    key: t.key,
    label: t.label,
    sortOrder: t.sortOrder,
    isActive: t.isActive,
    isSystemDefault: t.isSystem,
  }));
}

export async function addRelationship(tx: Tx, tenantId: string, key: string, label: unknown): Promise<Refusal | null> {
  const name = cleanName(label);
  if (!name) return BAD_NAME;
  const types = await loadRelationshipTypes(tx, tenantId, { includeInactive: true });
  if (types.some((t) => t.key === key || t.label.trim().toLowerCase() === name.toLowerCase())) {
    return { error: "A relationship with that name already exists. Switch it on if it is disabled.", status: 409 };
  }
  await materializeRelationshipDefaults(tx, tenantId);
  await tx.insert(familyRelationshipTypes).values({ tenantId, key, label: name, sortOrder: 500, isActive: true, isSystem: false });
  return null;
}

export async function changeRelationship(
  tx: Tx,
  tenantId: string,
  key: string,
  change: { label?: unknown; isActive?: unknown; sortOrder?: unknown },
): Promise<Refusal | null> {
  const patch: Partial<typeof familyRelationshipTypes.$inferInsert> = { updatedAt: new Date() };
  if (change.label !== undefined) {
    const name = cleanName(change.label);
    if (!name) return BAD_NAME;
    patch.label = name;
  }
  if (typeof change.isActive === "boolean") {
    if (!change.isActive && key === HEAD_ROLE) return HEAD_STAYS;
    patch.isActive = change.isActive;
  }
  if (typeof change.sortOrder === "number" && Number.isInteger(change.sortOrder)) patch.sortOrder = change.sortOrder;
  await materializeRelationshipDefaults(tx, tenantId);
  const [row] = await tx.update(familyRelationshipTypes).set(patch).where(rowOf(tenantId, key)).returning();
  return row ? null : NOT_FOUND;
}

/**
 * A shipped relationship is switched off. The firm's own is deleted, unless a
 * client is recorded with it — their record would be left with a relationship
 * nothing can name. `mayDelete` throws for someone who may not delete records.
 */
export async function removeRelationship(tx: Tx, tenantId: string, key: string, mayDelete: () => void): Promise<Refusal | null> {
  if (key === HEAD_ROLE) return HEAD_STAYS;
  await materializeRelationshipDefaults(tx, tenantId);
  const [row] = await tx.select().from(familyRelationshipTypes).where(rowOf(tenantId, key)).limit(1);
  if (!row) return NOT_FOUND;
  if (row.isSystem) {
    await tx.update(familyRelationshipTypes).set({ isActive: false, updatedAt: new Date() }).where(rowOf(tenantId, key));
    return null;
  }
  mayDelete();
  const used = await tx.execute(sql`SELECT count(*)::int AS n FROM investors WHERE tenant_id = ${tenantId}::uuid AND family_role = ${key}`);
  const n = Number((used.rows[0] as { n?: number } | undefined)?.n ?? 0);
  if (n > 0) {
    return { error: `${n.toLocaleString("en-IN")} ${n === 1 ? "client has" : "clients have"} this relationship. Switch it off instead.`, status: 409 };
  }
  await tx.delete(familyRelationshipTypes).where(rowOf(tenantId, key));
  return null;
}
