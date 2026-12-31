/** One person's saved filters. Every read and write is pinned to their own user id. */

import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { savedFilters } from "@/db/schema/saved_filters";
import type { SessionUser } from "@/lib/auth/session";
import { cleanName, filterParams, MAX_SAVED_PER_LIST } from "./core";

export class SavedFilterError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

const mine = (s: SessionUser) => and(eq(savedFilters.tenantId, s.tenantId), eq(savedFilters.userId, s.userId));

export async function listSaved(tx: Tx, session: SessionUser, listKey: string) {
  return tx
    .select({ id: savedFilters.id, name: savedFilters.name, params: savedFilters.params, pinned: savedFilters.pinned })
    .from(savedFilters)
    .where(and(mine(session), eq(savedFilters.listKey, listKey)))
    .orderBy(desc(savedFilters.pinned), asc(savedFilters.createdAt), asc(savedFilters.id));
}

/** Saves under this name; a filter already called that (any case) takes the new conditions. */
export async function saveFilter(tx: Tx, session: SessionUser, listKey: string, rawName: string, search: string) {
  const name = cleanName(rawName);
  const params = filterParams(search);
  if (!name) throw new SavedFilterError("Give the filter a name.");
  if (!params) throw new SavedFilterError("Choose some filters first.");
  const existing = await listSaved(tx, session, listKey);
  const same = existing.find((f) => f.name.toLowerCase() === name.toLowerCase());
  if (same) {
    await tx.update(savedFilters).set({ name, params, updatedAt: new Date() }).where(and(mine(session), eq(savedFilters.id, same.id)));
    return same.id;
  }
  if (existing.length >= MAX_SAVED_PER_LIST) {
    throw new SavedFilterError(`A list holds up to ${MAX_SAVED_PER_LIST} saved filters. Delete one first.`);
  }
  const [row] = await tx
    .insert(savedFilters)
    .values({ tenantId: session.tenantId, userId: session.userId, listKey, name, params })
    .returning({ id: savedFilters.id });
  return row.id;
}

/** Filters a browser had kept for itself: added where the name is free, never over one already saved. */
export async function importFilters(tx: Tx, session: SessionUser, listKey: string, items: Array<{ name: string; params: string; pinned?: boolean }>) {
  const existing = await listSaved(tx, session, listKey);
  const taken = new Set(existing.map((f) => f.name.toLowerCase()));
  let room = MAX_SAVED_PER_LIST - existing.length;
  for (const item of items) {
    const name = cleanName(item.name);
    const params = filterParams(item.params);
    if (room <= 0 || !name || !params || taken.has(name.toLowerCase())) continue;
    await tx.insert(savedFilters).values({ tenantId: session.tenantId, userId: session.userId, listKey, name, params, pinned: item.pinned === true });
    taken.add(name.toLowerCase());
    room--;
  }
}

export async function changeFilter(tx: Tx, session: SessionUser, id: string, change: { name?: string; params?: string; pinned?: boolean }) {
  const [row] = await tx.select().from(savedFilters).where(and(mine(session), eq(savedFilters.id, id))).limit(1);
  if (!row) throw new SavedFilterError("That saved filter is not there any more.", 404);
  const name = change.name === undefined ? row.name : cleanName(change.name);
  const params = change.params === undefined ? row.params : filterParams(change.params);
  if (!name) throw new SavedFilterError("Give the filter a name.");
  if (!params) throw new SavedFilterError("Choose some filters first.");
  const [clash] = await tx
    .select({ id: savedFilters.id })
    .from(savedFilters)
    .where(and(mine(session), eq(savedFilters.listKey, row.listKey), sql`lower(${savedFilters.name}) = lower(${name})`, sql`${savedFilters.id} <> ${id}::uuid`))
    .limit(1);
  if (clash) throw new SavedFilterError("Another saved filter already has that name.", 409);
  await tx.update(savedFilters).set({ name, params, pinned: change.pinned ?? row.pinned, updatedAt: new Date() }).where(and(mine(session), eq(savedFilters.id, id)));
}

export async function removeFilter(tx: Tx, session: SessionUser, id: string) {
  await tx.delete(savedFilters).where(and(mine(session), eq(savedFilters.id, id)));
}
