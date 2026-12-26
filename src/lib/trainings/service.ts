/**
 * Team Trainings — reads and writes. Every function runs inside the caller's
 * `withTenant` transaction and also names the tenant in its WHERE. Who may see
 * or change what is decided by the TrainingScope (./access).
 */

import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { teamTrainingAttendees, teamTrainingFiles, teamTrainings } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { isUuid } from "@/lib/couriers/entry";
import { formatIstDateTime, istToday } from "@/lib/dates/ist-input";
import { createNotification } from "@/lib/notifications/create";
import { mayEditTraining, personVisible, type TrainingScope } from "./access";
import type { Attendance, AttendanceInput, NewTrainingInput, TrainingCategory, TrainingInput, TrainingMode, TrainingStatus } from "./entry";
import { fyToDate, heldOn, nextDue, trainingBase, viewCondition } from "./list-filter";

type Actor = { tenantId: string; userId: string };

const refuse = (message: string, status = 400) => Object.assign(new Error(message), { status });

const audit = (tx: Tx, actor: Actor, action: string, id: string, extra: { before?: Record<string, unknown>; after?: Record<string, unknown>; meta?: Record<string, unknown> } = {}) =>
  recordAudit(tx, { tenantId: actor.tenantId, actorUserId: actor.userId, action, entityType: "training", entityId: id, ...extra });

const uuids = (ids: string[]) => sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);

/** The team a training can be for: active logins of the firm, never AINA staff or client logins. */
const TEAM = sql`u.deleted_at IS NULL AND u.status = 'active'
  AND NOT (u.roles && ARRAY['platform_admin', 'platform_support', 'investor']::text[])`;

/* ── Reading ───────────────────────────────────────────────────────────── */

export type TrainingRow = {
  id: string;
  title: string;
  category: TrainingCategory;
  mode: TrainingMode;
  startsAt: string;
  durationMinutes: number | null;
  trainer: string | null;
  organisation: string | null;
  venue: string | null;
  isMandatory: boolean;
  repeatMonths: number | null;
  status: TrainingStatus;
  notes: string | null;
  previousId: string | null;
  createdBy: string | null;
  createdByName: string | null;
  /** India date it is due again, while no later training has been set up. */
  nextDue: string | null;
  /** People on it that the viewer may see. */
  people: number;
  attended: number;
  absent: number;
  /** The viewer's own place on it. */
  mine: Attendance | null;
};

function columns(scope: TrainingScope): SQL {
  const count = (more: SQL) => sql`(SELECT count(*)::int FROM team_training_attendees c
    WHERE c.training_id = team_trainings.id AND ${personVisible(scope, sql`c.user_id`)}${more})`;
  return sql`
    team_trainings.id, team_trainings.title, team_trainings.category, team_trainings.mode,
    team_trainings.starts_at AS "startsAt", team_trainings.duration_minutes AS "durationMinutes",
    team_trainings.trainer, team_trainings.organisation, team_trainings.venue,
    team_trainings.is_mandatory AS "isMandatory", team_trainings.repeat_months AS "repeatMonths",
    team_trainings.status, team_trainings.notes, team_trainings.previous_id AS "previousId",
    team_trainings.created_by AS "createdBy",
    (SELECT cu.name FROM users cu WHERE cu.id = team_trainings.created_by) AS "createdByName",
    to_char(${nextDue}, 'YYYY-MM-DD') AS "nextDue",
    ${count(sql``)} AS people,
    ${count(sql` AND c.attendance = 'attended'`)} AS attended,
    ${count(sql` AND c.attendance = 'absent'`)} AS absent,
    (SELECT m.attendance FROM team_training_attendees m
      WHERE m.training_id = team_trainings.id AND m.user_id = ${scope.userId}::uuid) AS mine`;
}

const toRow = (r: Record<string, unknown>): TrainingRow => ({ ...(r as unknown as TrainingRow), startsAt: new Date(r.startsAt as string).toISOString() });

export async function listTrainings(
  tx: Tx, scope: TrainingScope, conds: SQL[], page: number, pageSize: number,
): Promise<{ rows: TrainingRow[]; total: number }> {
  const where = sql.join(conds, sql` AND `);
  const counted = await tx.execute(sql`SELECT count(*)::int AS n FROM team_trainings WHERE ${where}`);
  // Ahead first (soonest on top), then what was held, latest first.
  const rows = await tx.execute(sql`
    SELECT ${columns(scope)} FROM team_trainings
     WHERE ${where}
     ORDER BY (team_trainings.status = 'planned' AND team_trainings.starts_at > now()) DESC,
              CASE WHEN team_trainings.status = 'planned' AND team_trainings.starts_at > now() THEN team_trainings.starts_at END ASC,
              team_trainings.starts_at DESC, team_trainings.id
     LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
  `);
  return { rows: (rows.rows as Record<string, unknown>[]).map(toRow), total: Number((counted.rows[0] as { n: number }).n) };
}

export type TrainingStats = {
  /** Trainings the viewer may see, whatever the filters. */
  all: number;
  upcoming: number;
  unmarked: number;
  done: number;
  due: number;
  /** Training hours this year: each person who attended × its duration. Null when no duration is recorded. */
  hours: number | null;
};

export async function trainingStats(tx: Tx, tenantId: string, scope: TrainingScope): Promise<TrainingStats> {
  const now = new Date();
  const done = viewCondition("done", scope, now);
  const r = await tx.execute(sql`
    SELECT count(*)::int AS "all",
           count(*) FILTER (WHERE ${viewCondition("upcoming", scope, now)})::int AS upcoming,
           count(*) FILTER (WHERE ${viewCondition("unmarked", scope, now)})::int AS unmarked,
           count(*) FILTER (WHERE ${done})::int AS done,
           count(*) FILTER (WHERE ${viewCondition("due", scope, now)})::int AS due,
           (sum(team_trainings.duration_minutes * (
              SELECT count(*) FROM team_training_attendees h
               WHERE h.training_id = team_trainings.id AND h.attendance = 'attended' AND ${personVisible(scope, sql`h.user_id`)}
            )) FILTER (WHERE ${done} AND team_trainings.duration_minutes IS NOT NULL) / 60.0)::float8 AS hours
      FROM team_trainings
     WHERE ${sql.join(trainingBase(tenantId, scope), sql` AND `)}
  `);
  return r.rows[0] as unknown as TrainingStats;
}

export async function getTraining(tx: Tx, tenantId: string, scope: TrainingScope, id: string): Promise<TrainingRow | null> {
  if (!isUuid(id)) return null;
  const r = await tx.execute(sql`
    SELECT ${columns(scope)} FROM team_trainings
     WHERE team_trainings.id = ${id}::uuid AND ${sql.join(trainingBase(tenantId, scope), sql` AND `)}
     LIMIT 1
  `);
  return r.rows[0] ? toRow(r.rows[0] as Record<string, unknown>) : null;
}

export type AttendeeRow = {
  userId: string;
  name: string;
  branch: string | null;
  attendance: Attendance;
  score: number | null;
  certificateNo: string | null;
  remarks: string | null;
};

/** The people on a training that the viewer may see. */
export async function trainingPeople(tx: Tx, tenantId: string, scope: TrainingScope, id: string): Promise<AttendeeRow[]> {
  const r = await tx.execute(sql`
    SELECT a.user_id AS "userId", u.name, b.name AS branch, a.attendance, a.score::float8 AS score,
           a.certificate_no AS "certificateNo", a.remarks
      FROM team_training_attendees a
      JOIN users u ON u.id = a.user_id
      LEFT JOIN branches b ON b.id = u.branch_id
     WHERE a.training_id = ${id}::uuid AND a.tenant_id = ${tenantId}::uuid AND ${personVisible(scope, sql`a.user_id`)}
     ORDER BY lower(u.name), a.user_id
  `);
  return r.rows as unknown as AttendeeRow[];
}

export type TeamOption = { id: string; name: string; branch: string | null };

/** Who can be put on a training: the active team, within the viewer's reach. */
export async function teamOptions(tx: Tx, tenantId: string, scope: TrainingScope): Promise<TeamOption[]> {
  const r = await tx.execute(sql`
    SELECT u.id, u.name, b.name AS branch
      FROM users u LEFT JOIN branches b ON b.id = u.branch_id
     WHERE u.tenant_id = ${tenantId}::uuid AND ${TEAM} AND ${personVisible(scope, sql`u.id`)}
     ORDER BY lower(u.name), u.id
  `);
  return r.rows as unknown as TeamOption[];
}

export type PersonSummary = {
  userId: string;
  name: string;
  branch: string | null;
  attended: number;
  hours: number | null;
  missed: number;
  upcoming: number;
  /** India date of the last training attended, any year. */
  lastOn: string | null;
};

/** Each team member's training this financial year. */
export async function peopleSummary(tx: Tx, tenantId: string, scope: TrainingScope, userId?: string): Promise<PersonSummary[]> {
  const { from, to } = fyToDate();
  const inYear = sql`team_trainings.status = 'completed' AND ${heldOn} BETWEEN ${from}::date AND ${to}::date`;
  const r = await tx.execute(sql`
    SELECT u.id AS "userId", u.name, b.name AS branch,
           count(team_trainings.id) FILTER (WHERE ${inYear} AND a.attendance = 'attended')::int AS attended,
           (sum(team_trainings.duration_minutes) FILTER (WHERE ${inYear} AND a.attendance = 'attended') / 60.0)::float8 AS hours,
           count(team_trainings.id) FILTER (WHERE ${inYear} AND a.attendance = 'absent')::int AS missed,
           count(team_trainings.id) FILTER (WHERE team_trainings.status = 'planned' AND team_trainings.starts_at > now())::int AS upcoming,
           to_char(max(${heldOn}) FILTER (WHERE team_trainings.status = 'completed' AND a.attendance = 'attended'), 'YYYY-MM-DD') AS "lastOn"
      FROM users u
      LEFT JOIN branches b ON b.id = u.branch_id
      LEFT JOIN team_training_attendees a ON a.user_id = u.id AND a.tenant_id = u.tenant_id
      LEFT JOIN team_trainings ON team_trainings.id = a.training_id AND team_trainings.deleted_at IS NULL
     WHERE u.tenant_id = ${tenantId}::uuid AND ${userId ? sql`u.id = ${userId}::uuid` : TEAM} AND ${personVisible(scope, sql`u.id`)}
     GROUP BY u.id, u.name, b.name
     ORDER BY lower(u.name), u.id
  `);
  return r.rows as unknown as PersonSummary[];
}

export type PersonTraining = {
  id: string; title: string; category: TrainingCategory; startsAt: string; durationMinutes: number | null;
  status: TrainingStatus; attendance: Attendance; score: number | null; certificateNo: string | null;
};

/** One person's trainings, latest first — for their team member page. */
export async function personTrainings(tx: Tx, tenantId: string, scope: TrainingScope, userId: string, limit = 5): Promise<PersonTraining[]> {
  const r = await tx.execute(sql`
    SELECT team_trainings.id, team_trainings.title, team_trainings.category, team_trainings.starts_at AS "startsAt",
           team_trainings.duration_minutes AS "durationMinutes", team_trainings.status, a.attendance,
           a.score::float8 AS score, a.certificate_no AS "certificateNo"
      FROM team_training_attendees a
      JOIN team_trainings ON team_trainings.id = a.training_id
     WHERE a.user_id = ${userId}::uuid AND ${personVisible(scope, sql`a.user_id`)} AND team_trainings.status <> 'cancelled'
       AND ${sql.join(trainingBase(tenantId, scope), sql` AND `)}
     ORDER BY team_trainings.starts_at DESC, team_trainings.id
     LIMIT ${limit}
  `);
  return (r.rows as Record<string, unknown>[]).map((x) => ({ ...(x as unknown as PersonTraining), startsAt: new Date(x.startsAt as string).toISOString() }));
}

/* ── Writing ───────────────────────────────────────────────────────────── */

/** Only active team members within the viewer's reach can be put on a training. */
async function assertPeople(tx: Tx, tenantId: string, scope: TrainingScope, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const r = await tx.execute(sql`
    SELECT count(*)::int AS n FROM users u
     WHERE u.tenant_id = ${tenantId}::uuid AND u.id IN (${uuids(ids)}) AND ${TEAM} AND ${personVisible(scope, sql`u.id`)}
  `);
  if (Number((r.rows[0] as { n: number }).n) !== ids.length) throw refuse("Someone on the list is not in your active team. Choose again.");
}

const isAhead = (iso: string) => new Date(iso).getTime() > Date.now();

async function tell(tx: Tx, actor: Actor, userIds: string[], kind: string, title: string, training: { id: string; startsAt: string }) {
  const to = userIds.filter((u) => u !== actor.userId);
  if (!to.length) return;
  const r = await tx.execute(sql`SELECT u.id FROM users u WHERE u.tenant_id = ${actor.tenantId}::uuid AND u.id IN (${uuids(to)}) AND ${TEAM}`);
  for (const { id } of r.rows as Array<{ id: string }>) {
    await createNotification(tx, {
      tenantId: actor.tenantId, userId: id, kind, title, body: formatIstDateTime(training.startsAt),
      linkUrl: `/dashboard/trainings/${training.id}`, meta: { trainingId: training.id, by: actor.userId },
    });
  }
}

const details = (input: TrainingInput) => ({
  title: input.title,
  category: input.category,
  mode: input.mode,
  startsAt: new Date(input.startsAt),
  durationMinutes: input.durationHours === null ? null : Math.max(1, Math.round(input.durationHours * 60)),
  trainer: input.trainer,
  organisation: input.organisation,
  venue: input.venue,
  isMandatory: input.isMandatory,
  repeatMonths: input.repeatMonths,
  notes: input.notes,
});

export async function createTraining(tx: Tx, actor: Actor, scope: TrainingScope, input: NewTrainingInput): Promise<string> {
  const { attendeeIds, allAttended, previousId } = input;
  if (allAttended && isAhead(input.startsAt)) throw refuse("This training has not been held yet. Choose the date it was held.");
  await assertPeople(tx, actor.tenantId, scope, attendeeIds);
  if (previousId && !(await getTraining(tx, actor.tenantId, scope, previousId))) throw refuse("The earlier training was not found.", 404);

  const [made] = await tx
    .insert(teamTrainings)
    .values({ ...details(input), previousId, status: allAttended ? "completed" : "planned", tenantId: actor.tenantId, createdBy: actor.userId })
    .returning({ id: teamTrainings.id });
  await tx.insert(teamTrainingAttendees).values(attendeeIds.map((userId) => ({
    tenantId: actor.tenantId, trainingId: made.id, userId, attendance: allAttended ? ("attended" as const) : ("invited" as const),
  })));
  await audit(tx, actor, "training.create", made.id, { after: { ...details(input), attendeeIds, allAttended } });
  if (isAhead(input.startsAt)) await tell(tx, actor, attendeeIds, "training.added", `Training: ${input.title}`, { id: made.id, startsAt: input.startsAt });
  return made.id;
}

async function editable(tx: Tx, actor: Actor, scope: TrainingScope, id: string): Promise<TrainingRow> {
  // One change at a time, so two saves cannot both add the same person.
  if (isUuid(id)) await tx.execute(sql`SELECT 1 FROM team_trainings WHERE id = ${id}::uuid AND tenant_id = ${actor.tenantId}::uuid FOR UPDATE`);
  const t = await getTraining(tx, actor.tenantId, scope, id);
  if (!t) throw refuse("Training not found", 404);
  if (!mayEditTraining(scope, t)) throw refuse("Only the person who set this training up, or the owner, can change it.", 403);
  return t;
}

export async function updateTraining(tx: Tx, actor: Actor, scope: TrainingScope, id: string, input: TrainingInput): Promise<void> {
  const before = await editable(tx, actor, scope, id);
  if (before.status === "completed" && isAhead(input.startsAt)) throw refuse("This training is completed, so its date cannot be in the future.");

  // Only people the viewer sees are compared: a branch head's save never drops a colleague of another branch.
  const current = await trainingPeople(tx, actor.tenantId, scope, id);
  const wanted = new Set(input.attendeeIds);
  const had = new Set(current.map((p) => p.userId));
  const added = input.attendeeIds.filter((u) => !had.has(u));
  const removed = current.filter((p) => !wanted.has(p.userId));
  const marked = removed.find((p) => p.attendance !== "invited");
  if (marked) throw refuse(`${marked.name}'s attendance is recorded. Set it back to "Not marked" before removing them.`);
  await assertPeople(tx, actor.tenantId, scope, added);

  await tx.update(teamTrainings).set({ ...details(input), updatedAt: new Date() })
    .where(and(eq(teamTrainings.id, id), eq(teamTrainings.tenantId, actor.tenantId)));
  if (removed.length) {
    await tx.delete(teamTrainingAttendees).where(and(
      eq(teamTrainingAttendees.trainingId, id), eq(teamTrainingAttendees.tenantId, actor.tenantId),
      inArray(teamTrainingAttendees.userId, removed.map((p) => p.userId)),
    ));
  }
  if (added.length) {
    await tx.insert(teamTrainingAttendees).values(added.map((userId) => ({ tenantId: actor.tenantId, trainingId: id, userId })));
  }
  await audit(tx, actor, "training.update", id, {
    before, after: details(input), meta: { added, removed: removed.map((p) => p.userId) },
  });

  if (before.status === "planned" && isAhead(input.startsAt)) {
    const at = { id, startsAt: input.startsAt };
    await tell(tx, actor, added, "training.added", `Training: ${input.title}`, at);
    if (new Date(before.startsAt).getTime() !== new Date(input.startsAt).getTime()) {
      const stayed = await tx.select({ userId: teamTrainingAttendees.userId }).from(teamTrainingAttendees)
        .where(and(eq(teamTrainingAttendees.trainingId, id), eq(teamTrainingAttendees.tenantId, actor.tenantId)));
      await tell(tx, actor, stayed.map((s) => s.userId).filter((u) => !added.includes(u)), "training.moved", `New time: ${input.title}`, at);
    }
  }
}

/**
 * Marks who came. Saving it is what completes a planned training. A branch head
 * marks their own people on any training those people are on.
 */
export async function saveAttendance(tx: Tx, actor: Actor, scope: TrainingScope, id: string, input: AttendanceInput): Promise<void> {
  if (scope.kind === "self") throw refuse("You don't have permission to mark attendance.", 403);
  if (isUuid(id)) await tx.execute(sql`SELECT 1 FROM team_trainings WHERE id = ${id}::uuid AND tenant_id = ${actor.tenantId}::uuid FOR UPDATE`);
  const t = await getTraining(tx, actor.tenantId, scope, id);
  if (!t) throw refuse("Training not found", 404);
  if (t.status === "cancelled") throw refuse("This training is cancelled.");
  const anyMarked = input.rows.some((r) => r.attendance !== "invited");
  // Marked on the day itself is fine: people often record it while the session runs.
  if (t.status === "planned" && anyMarked && istToday(new Date(t.startsAt)) > istToday()) throw refuse("This training has not been held yet.");

  const before = new Map((await trainingPeople(tx, actor.tenantId, scope, id)).map((p) => [p.userId, p]));
  const changes: Array<Record<string, unknown>> = [];
  for (const row of input.rows) {
    const old = before.get(row.userId);
    if (!old) throw refuse("Someone on the list is no longer on this training. Refresh the page.", 409);
    const present = row.attendance === "attended";
    const next = { attendance: row.attendance, score: present ? row.score : null, certificateNo: present ? row.certificateNo : null, remarks: row.remarks };
    if (next.attendance === old.attendance && next.score === old.score && next.certificateNo === old.certificateNo && next.remarks === old.remarks) continue;
    await tx.update(teamTrainingAttendees)
      .set({ ...next, score: next.score === null ? null : String(next.score), updatedAt: new Date() })
      .where(and(eq(teamTrainingAttendees.trainingId, id), eq(teamTrainingAttendees.userId, row.userId), eq(teamTrainingAttendees.tenantId, actor.tenantId)));
    changes.push({ userId: row.userId, from: old.attendance, to: next.attendance, score: next.score, certificateNo: next.certificateNo });
  }
  if (t.status === "planned" && anyMarked) {
    await tx.update(teamTrainings).set({ status: "completed", updatedAt: new Date() })
      .where(and(eq(teamTrainings.id, id), eq(teamTrainings.tenantId, actor.tenantId)));
  }
  if (changes.length) await audit(tx, actor, "training.attendance", id, { meta: { changes } });
}

/** Cancel a planned training, or bring a cancelled one back. */
export async function setTrainingStatus(tx: Tx, actor: Actor, scope: TrainingScope, id: string, status: "planned" | "cancelled"): Promise<void> {
  const t = await editable(tx, actor, scope, id);
  if (t.status === status) return;
  if (t.status === "completed") throw refuse("This training is completed, so it cannot be cancelled.");
  await tx.update(teamTrainings).set({ status, updatedAt: new Date() })
    .where(and(eq(teamTrainings.id, id), eq(teamTrainings.tenantId, actor.tenantId)));
  await audit(tx, actor, status === "cancelled" ? "training.cancel" : "training.restore", id, { before: { status: t.status }, after: { status } });
  if (isAhead(t.startsAt)) {
    const on = await tx.select({ userId: teamTrainingAttendees.userId }).from(teamTrainingAttendees)
      .where(and(eq(teamTrainingAttendees.trainingId, id), eq(teamTrainingAttendees.tenantId, actor.tenantId)));
    await tell(tx, actor, on.map((o) => o.userId), status === "cancelled" ? "training.cancelled" : "training.added",
      `${status === "cancelled" ? "Cancelled" : "Training"}: ${t.title}`, { id, startsAt: t.startsAt });
  }
}

export async function deleteTraining(tx: Tx, actor: Actor, scope: TrainingScope, id: string): Promise<void> {
  const t = await editable(tx, actor, scope, id);
  await tx.update(teamTrainings).set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(teamTrainings.id, id), eq(teamTrainings.tenantId, actor.tenantId)));
  await audit(tx, actor, "training.delete", id, { before: t });
}

/* ── Files ─────────────────────────────────────────────────────────────── */

export type TrainingFile = {
  id: string;
  fileName: string;
  contentType: string | null;
  sizeBytes: number | null;
  /** The person the certificate belongs to; null = the training's own file. */
  userId: string | null;
  personName: string | null;
  uploadedBy: string | null;
  createdAt: string;
  storageKey: string;
};

/** The training's own files for everyone on it; a certificate for those who may see that person. */
export async function trainingFiles(tx: Tx, tenantId: string, scope: TrainingScope, trainingId: string, fileId?: string): Promise<TrainingFile[]> {
  if (!isUuid(trainingId) || (fileId !== undefined && !isUuid(fileId))) return [];
  const r = await tx.execute(sql`
    SELECT f.id, f.file_name AS "fileName", f.content_type AS "contentType", f.size_bytes::float8 AS "sizeBytes",
           f.user_id AS "userId", u.name AS "personName", f.uploaded_by AS "uploadedBy", f.created_at AS "createdAt", f.storage_key AS "storageKey"
      FROM team_training_files f
      LEFT JOIN users u ON u.id = f.user_id
     WHERE f.training_id = ${trainingId}::uuid AND f.tenant_id = ${tenantId}::uuid AND f.deleted_at IS NULL
       ${fileId ? sql`AND f.id = ${fileId}::uuid` : sql``}
       AND (f.user_id IS NULL OR ${personVisible(scope, sql`f.user_id`)})
     ORDER BY (f.user_id IS NOT NULL), lower(u.name), f.created_at, f.id
  `);
  return (r.rows as Record<string, unknown>[]).map((x) => ({ ...(x as unknown as TrainingFile), createdAt: new Date(x.createdAt as string).toISOString() }));
}

/**
 * Whose file this will be, or a refusal. Someone who only attends may add their
 * own certificate and nothing else.
 */
export async function filePlace(tx: Tx, tenantId: string, scope: TrainingScope, trainingId: string, forUserId: string | null): Promise<{ userId: string | null }> {
  const t = await getTraining(tx, tenantId, scope, trainingId);
  if (!t) throw refuse("Training not found", 404);
  const userId = scope.kind === "self" ? scope.userId : forUserId;
  if (userId) {
    const on = await trainingPeople(tx, tenantId, scope, trainingId);
    if (!on.some((p) => p.userId === userId)) throw refuse("That person is not on this training.");
  } else if (!mayEditTraining(scope, t)) {
    throw refuse("Choose whose certificate this is.", 403);
  }
  return { userId };
}

export async function addTrainingFile(tx: Tx, actor: Actor, trainingId: string, file: {
  userId: string | null; fileName: string; contentType: string | null; sizeBytes: number; storageKey: string;
}): Promise<string> {
  const [row] = await tx.insert(teamTrainingFiles)
    .values({ ...file, tenantId: actor.tenantId, trainingId, uploadedBy: actor.userId })
    .returning({ id: teamTrainingFiles.id });
  await audit(tx, actor, "training.file.add", trainingId, { meta: { fileId: row.id, fileName: file.fileName, userId: file.userId } });
  return row.id;
}

export async function removeTrainingFile(tx: Tx, actor: Actor, scope: TrainingScope, trainingId: string, fileId: string): Promise<void> {
  const t = await getTraining(tx, actor.tenantId, scope, trainingId);
  const [file] = t ? await trainingFiles(tx, actor.tenantId, scope, trainingId, fileId) : [];
  if (!t || !file) throw refuse("File not found", 404);
  const allowed = file.uploadedBy === actor.userId || mayEditTraining(scope, t) || (scope.kind === "branch" && file.userId !== null);
  if (!allowed) throw refuse("You can only remove files you added.", 403);
  await tx.update(teamTrainingFiles).set({ deletedAt: new Date() })
    .where(and(eq(teamTrainingFiles.id, fileId), eq(teamTrainingFiles.tenantId, actor.tenantId)));
  await audit(tx, actor, "training.file.remove", trainingId, { before: { fileId, fileName: file.fileName, userId: file.userId } });
}
