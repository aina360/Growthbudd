/**
 * Daily Activities — reads and writes. Every function runs inside the caller's
 * `withTenant` transaction, names the tenant in its WHERE and is cut to the
 * viewer: someone without the firm view reaches only their own entries. The firm
 * switch and the write permission are the caller's (lib/daily-activities/access.ts).
 */

import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { db } from "@/db/client";
import { dailyActivities, users } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { isUuid } from "@/lib/visitors/entry";
import type { ActivityViewer } from "./access";
import {
  ACTIVITY_PAGE_SIZE, isFiltered, type ActivityFilter, type ActivityInput, type ActivityLine, type ActivityPatch,
} from "./entry";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type ActivityRow = {
  id: string;
  userId: string;
  userName: string | null;
  activityDate: string;
  tasks: ActivityLine[];
  createdByName: string | null;
  createdAt: string;
};

export type ActivityMember = { id: string; name: string };

const refuse = (message: string, status = 400) => Object.assign(new Error(message), { status });

const member = alias(users, "activity_member");
const recordedBy = alias(users, "activity_recorder");

const columns = {
  id: dailyActivities.id,
  userId: dailyActivities.userId,
  userName: member.name,
  activityDate: dailyActivities.activityDate,
  tasks: dailyActivities.tasks,
  createdByName: recordedBy.name,
  createdAt: dailyActivities.createdAt,
};

type Selected = Omit<ActivityRow, "createdAt"> & { createdAt: Date };

const toRow = (r: Selected): ActivityRow => ({ ...r, createdAt: r.createdAt.toISOString() });

/** The entries this viewer may reach that have not been deleted. */
function visible(viewer: ActivityViewer): SQL[] {
  const where: SQL[] = [eq(dailyActivities.tenantId, viewer.tenantId), isNull(dailyActivities.deletedAt)];
  if (!viewer.seesAll) where.push(eq(dailyActivities.userId, viewer.userId));
  return where;
}

/** `%` and `_` typed in the search box are text, not wildcards. */
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

function conditions(viewer: ActivityViewer, f: ActivityFilter): SQL[] {
  const where = visible(viewer);
  if (f.from) where.push(gte(dailyActivities.activityDate, f.from));
  if (f.to) where.push(lte(dailyActivities.activityDate, f.to));
  if (f.members.length) where.push(inArray(dailyActivities.userId, f.members));
  if (f.statuses.length) {
    const wanted = sql.join(f.statuses.map((s) => sql`${s}`), sql`, `);
    where.push(sql`EXISTS (SELECT 1 FROM jsonb_array_elements(${dailyActivities.tasks}) AS line WHERE line ->> 'status' IN (${wanted}))`);
  }
  if (f.q) {
    const term = like(f.q);
    where.push(or(
      sql`${member.name} ILIKE ${term}`,
      sql`EXISTS (SELECT 1 FROM jsonb_array_elements(${dailyActivities.tasks}) AS line WHERE line ->> 'task' ILIKE ${term})`,
    )!);
  }
  return where;
}

export async function listActivities(
  tx: Tx,
  viewer: ActivityViewer,
  filter: ActivityFilter,
): Promise<{ rows: ActivityRow[]; total: number; page: number; totalPages: number; hasAny: boolean }> {
  const where = and(...conditions(viewer, filter));
  const [count] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(dailyActivities)
    .leftJoin(member, eq(member.id, dailyActivities.userId))
    .where(where);
  const total = Number(count?.n ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / ACTIVITY_PAGE_SIZE));
  // A page past the end (the last row of it was just deleted) shows the last page.
  const page = Math.min(filter.page, totalPages);

  const rows = await tx
    .select(columns)
    .from(dailyActivities)
    .leftJoin(member, eq(member.id, dailyActivities.userId))
    .leftJoin(recordedBy, eq(recordedBy.id, dailyActivities.createdBy))
    .where(where)
    .orderBy(desc(dailyActivities.activityDate), asc(member.name), desc(dailyActivities.createdAt), asc(dailyActivities.id))
    .limit(ACTIVITY_PAGE_SIZE)
    .offset((page - 1) * ACTIVITY_PAGE_SIZE);

  let hasAny = total > 0;
  if (!hasAny && isFiltered(filter)) {
    const some = await tx.select({ id: dailyActivities.id }).from(dailyActivities).where(and(...visible(viewer))).limit(1);
    hasAny = some.length > 0;
  }
  return { rows: rows.map(toRow), total, page, totalPages, hasAny };
}

export async function getActivity(tx: Tx, viewer: ActivityViewer, id: string): Promise<ActivityRow | null> {
  if (!isUuid(id)) return null;
  const [row] = await tx
    .select(columns)
    .from(dailyActivities)
    .leftJoin(member, eq(member.id, dailyActivities.userId))
    .leftJoin(recordedBy, eq(recordedBy.id, dailyActivities.createdBy))
    .where(and(...visible(viewer), eq(dailyActivities.id, id)))
    .limit(1);
  return row ? toRow(row) : null;
}

const activeTeam = (tenantId: string) => and(eq(users.tenantId, tenantId), isNull(users.deletedAt), eq(users.status, "active"));

/** Whom an entry can be recorded for: the active team, or only yourself. */
export async function listActivityMembers(tx: Tx, viewer: ActivityViewer): Promise<ActivityMember[]> {
  const own = viewer.seesAll ? undefined : eq(users.id, viewer.userId);
  return tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(activeTeam(viewer.tenantId), own))
    .orderBy(asc(users.name));
}

/** The Team Member filter's choices: the active team, and anyone who has left but has entries. */
export async function listActivityFilterMembers(tx: Tx, viewer: ActivityViewer): Promise<ActivityMember[]> {
  if (!viewer.seesAll) return [];
  const named = tx.select({ id: dailyActivities.userId }).from(dailyActivities).where(and(...visible(viewer)));
  return tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(
      eq(users.tenantId, viewer.tenantId),
      or(and(isNull(users.deletedAt), eq(users.status, "active")), inArray(users.id, named)),
    ))
    .orderBy(asc(users.name));
}

async function assertMember(tx: Tx, viewer: ActivityViewer, userId: string): Promise<void> {
  if (!viewer.seesAll && userId !== viewer.userId) throw refuse("You can record only your own activities.", 403);
  const [found] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), activeTeam(viewer.tenantId)))
    .limit(1);
  if (!found) throw refuse("Team Member must be an active team member of your firm.");
}

const audit = (tx: Tx, viewer: ActivityViewer, action: string, id: string, userId: string, activityDate: string) =>
  recordAudit(tx, {
    tenantId: viewer.tenantId,
    actorUserId: viewer.userId,
    action,
    entityType: "daily_activity",
    entityId: id,
    meta: { teamMemberId: userId, activityDate },
  });

export async function createActivity(tx: Tx, viewer: ActivityViewer, input: ActivityInput): Promise<ActivityRow> {
  await assertMember(tx, viewer, input.userId);
  const [created] = await tx
    .insert(dailyActivities)
    .values({ ...input, tenantId: viewer.tenantId, createdBy: viewer.userId })
    .returning({ id: dailyActivities.id });
  await audit(tx, viewer, "daily_activity.create", created.id, input.userId, input.activityDate);
  return (await getActivity(tx, viewer, created.id))!;
}

export async function updateActivity(tx: Tx, viewer: ActivityViewer, id: string, patch: ActivityPatch): Promise<ActivityRow> {
  const current = await getActivity(tx, viewer, id);
  if (!current) throw refuse("Activity entry not found", 404);
  // Only a NEW choice is checked: an old entry keeps a colleague who has since left.
  if (patch.userId && patch.userId !== current.userId) await assertMember(tx, viewer, patch.userId);

  await tx
    .update(dailyActivities)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(...visible(viewer), eq(dailyActivities.id, id)));
  await audit(tx, viewer, "daily_activity.update", id, patch.userId ?? current.userId, patch.activityDate ?? current.activityDate);
  // Read back by tenant: an entry just moved to someone else is still the answer to this save.
  return (await getActivity(tx, { ...viewer, seesAll: true }, id))!;
}

/** Soft delete: the entry leaves the list; the row stays for the record. */
export async function deleteActivity(tx: Tx, viewer: ActivityViewer, id: string): Promise<void> {
  const current = await getActivity(tx, viewer, id);
  if (!current) throw refuse("Activity entry not found", 404);
  await tx
    .update(dailyActivities)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(...visible(viewer), eq(dailyActivities.id, id)));
  await audit(tx, viewer, "daily_activity.delete", id, current.userId, current.activityDate);
}
