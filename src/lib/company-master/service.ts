/**
 * Company Master — reads and writes. Every function runs inside the caller's
 * `withTenant` transaction and also names the tenant in its WHERE. The firm
 * switch and the permission are the caller's (lib/company-master/access.ts).
 */

import { and, eq, sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { companyContactMoves, companyContactNotes, companyContacts, companyMaster } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { can } from "@/lib/auth/rbac";
import { isUuid } from "@/lib/couriers/entry";
import { taskScopeSql } from "@/lib/tasks/scope";
import { meetingScopeSql } from "@/lib/review-meetings/scope";
import { mobileKey, type CompanyInput, type CompanyType, type MoveInput, type PersonEdit, type PersonInput } from "./entry";

type Actor = { tenantId: string; userId: string };

const refuse = (message: string, status = 400) => Object.assign(new Error(message), { status });

/** `%` and `_` typed in the search box are text, not wildcards. */
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const audit = (tx: Tx, actor: Actor, action: string, entityType: string, entityId: string, meta: Record<string, unknown>) =>
  recordAudit(tx, { tenantId: actor.tenantId, actorUserId: actor.userId, action, entityType, entityId, meta });

/* ── Companies ─────────────────────────────────────────────────────────── */

export type CompanyRow = {
  id: string;
  companyType: CompanyType;
  name: string;
  status: "active" | "inactive";
  ourCode: string | null;
  associatedSince: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  city: string | null;
  remarks: string | null;
  people: number;
};

const companyColumns = sql`
  c.id, c.company_type AS "companyType", c.name, c.status, c.our_code AS "ourCode",
  to_char(c.associated_since, 'YYYY-MM-DD') AS "associatedSince", c.phone, c.email, c.website, c.address, c.city, c.remarks,
  (SELECT count(*)::int FROM company_contacts p
    WHERE p.company_id = c.id AND p.tenant_id = c.tenant_id AND p.deleted_at IS NULL) AS people
`;

/** A search matches the company, or anyone who works there. */
function companySearch(q: string): SQL {
  const term = like(q);
  const digits = q.replace(/\D/g, "");
  const byNumber = digits.length >= 4 && /^[+0-9 ()-]+$/.test(q)
    ? sql` OR regexp_replace(coalesce(p.mobile, ''), '[^0-9]', '', 'g') LIKE ${`%${digits}%`}`
    : sql``;
  return sql`(c.name ILIKE ${term} OR c.our_code ILIKE ${term} OR c.city ILIKE ${term}
    OR EXISTS (SELECT 1 FROM company_contacts p WHERE p.company_id = c.id AND p.tenant_id = c.tenant_id AND p.deleted_at IS NULL
      AND (p.name ILIKE ${term} OR p.email ILIKE ${term} OR p.mobile ILIKE ${term} OR p.designation ILIKE ${term}${byNumber})))`;
}

export async function listCompanies(
  tx: Tx,
  tenantId: string,
  filter: { type: CompanyType | null; q: string },
): Promise<{ rows: CompanyRow[]; counts: Record<string, number> }> {
  const base = sql`c.tenant_id = ${tenantId}::uuid AND c.deleted_at IS NULL`;
  const search = filter.q ? sql` AND ${companySearch(filter.q)}` : sql``;
  const type = filter.type ? sql` AND c.company_type = ${filter.type}` : sql``;
  const rows = await tx.execute(sql`
    SELECT ${companyColumns} FROM company_master c
     WHERE ${base}${type}${search}
     ORDER BY lower(c.name), c.id
     LIMIT 2000
  `);
  const counted = await tx.execute(sql`
    SELECT c.company_type AS type, count(*)::int AS n FROM company_master c WHERE ${base}${search} GROUP BY c.company_type
  `);
  const counts: Record<string, number> = {};
  for (const r of counted.rows as Array<{ type: string; n: number }>) counts[r.type] = Number(r.n);
  return { rows: rows.rows as unknown as CompanyRow[], counts };
}

export async function getCompany(tx: Tx, tenantId: string, id: string): Promise<CompanyRow | null> {
  if (!isUuid(id)) return null;
  const r = await tx.execute(sql`
    SELECT ${companyColumns} FROM company_master c
     WHERE c.id = ${id}::uuid AND c.tenant_id = ${tenantId}::uuid AND c.deleted_at IS NULL
     LIMIT 1
  `);
  return (r.rows[0] as unknown as CompanyRow) ?? null;
}

/** Every company, for the pickers. */
export async function companyOptions(tx: Tx, tenantId: string): Promise<Array<{ id: string; name: string; companyType: CompanyType }>> {
  const r = await tx.execute(sql`
    SELECT id, name, company_type AS "companyType" FROM company_master
     WHERE tenant_id = ${tenantId}::uuid AND deleted_at IS NULL
     ORDER BY lower(name)
  `);
  return r.rows as Array<{ id: string; name: string; companyType: CompanyType }>;
}

async function assertNameFree(tx: Tx, tenantId: string, name: string, exceptId?: string) {
  const r = await tx.execute(sql`
    SELECT 1 FROM company_master
     WHERE tenant_id = ${tenantId}::uuid AND deleted_at IS NULL AND lower(name) = lower(${name})
       AND (${exceptId ?? null}::uuid IS NULL OR id <> ${exceptId ?? null}::uuid)
     LIMIT 1
  `);
  if (r.rows.length) throw refuse(`${name} is already in the Company Master.`, 409);
}

export async function createCompany(tx: Tx, actor: Actor, input: CompanyInput): Promise<CompanyRow> {
  await assertNameFree(tx, actor.tenantId, input.name);
  const [made] = await tx
    .insert(companyMaster)
    .values({ ...input, tenantId: actor.tenantId, createdBy: actor.userId })
    .returning({ id: companyMaster.id });
  await audit(tx, actor, "company.create", "company", made.id, { name: input.name, companyType: input.companyType });
  return (await getCompany(tx, actor.tenantId, made.id))!;
}

export async function updateCompany(tx: Tx, actor: Actor, id: string, input: CompanyInput): Promise<CompanyRow> {
  if (!(await getCompany(tx, actor.tenantId, id))) throw refuse("Company not found", 404);
  await assertNameFree(tx, actor.tenantId, input.name, id);
  await tx
    .update(companyMaster)
    .set({ ...input, updatedAt: new Date() })
    .where(and(eq(companyMaster.id, id), eq(companyMaster.tenantId, actor.tenantId)));
  await audit(tx, actor, "company.update", "company", id, { name: input.name });
  return (await getCompany(tx, actor.tenantId, id))!;
}

/** A company and its people in one transaction: if one of them is refused, nothing is saved. */
export async function createCompanyWithPeople(tx: Tx, actor: Actor, input: CompanyInput, people: PersonEdit[]): Promise<CompanyRow> {
  const company = await createCompany(tx, actor, input);
  await createPeople(tx, actor, company.id, people);
  return { ...company, people: people.length };
}

/** Soft delete, and only once nobody works there: a person is never left without a company. */
export async function deleteCompany(tx: Tx, actor: Actor, id: string): Promise<void> {
  const company = await getCompany(tx, actor.tenantId, id);
  if (!company) throw refuse("Company not found", 404);
  if (company.people > 0) {
    throw refuse(
      `${company.name} still has ${company.people} ${company.people === 1 ? "employee" : "employees"}. Move or delete them first.`,
      409,
    );
  }
  await tx
    .update(companyMaster)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(companyMaster.id, id), eq(companyMaster.tenantId, actor.tenantId)));
  await audit(tx, actor, "company.delete", "company", id, { name: company.name });
}

/* ── People ────────────────────────────────────────────────────────────── */

export type PersonRow = {
  id: string;
  companyId: string;
  companyName: string;
  companyType: CompanyType;
  name: string;
  designation: string | null;
  mobile: string | null;
  email: string | null;
  branch: string | null;
  department: string | null;
  joinedOn: string | null;
};

const personColumns = sql`
  p.id, p.company_id AS "companyId", c.name AS "companyName", c.company_type AS "companyType",
  p.name, p.designation, p.mobile, p.email, p.branch, p.department, to_char(p.joined_on, 'YYYY-MM-DD') AS "joinedOn"
`;

export async function getPerson(tx: Tx, tenantId: string, id: string): Promise<PersonRow | null> {
  if (!isUuid(id)) return null;
  const r = await tx.execute(sql`
    SELECT ${personColumns}
      FROM company_contacts p
      JOIN company_master c ON c.id = p.company_id
     WHERE p.id = ${id}::uuid AND p.tenant_id = ${tenantId}::uuid AND p.deleted_at IS NULL
     LIMIT 1
  `);
  return (r.rows[0] as unknown as PersonRow) ?? null;
}

export async function companyPeople(tx: Tx, tenantId: string, companyId: string): Promise<PersonRow[]> {
  const r = await tx.execute(sql`
    SELECT ${personColumns}
      FROM company_contacts p
      JOIN company_master c ON c.id = p.company_id
     WHERE p.company_id = ${companyId}::uuid AND p.tenant_id = ${tenantId}::uuid AND p.deleted_at IS NULL
     ORDER BY lower(p.name), p.id
  `);
  return r.rows as unknown as PersonRow[];
}

/** The people a list search finds, wherever they work. */
export async function searchPeople(
  tx: Tx,
  tenantId: string,
  filter: { type: CompanyType | null; q: string },
): Promise<PersonRow[]> {
  const term = like(filter.q);
  const digits = filter.q.replace(/\D/g, "");
  const byNumber = digits.length >= 4 && /^[+0-9 ()-]+$/.test(filter.q)
    ? sql` OR regexp_replace(coalesce(p.mobile, ''), '[^0-9]', '', 'g') LIKE ${`%${digits}%`}`
    : sql``;
  const type = filter.type ? sql` AND c.company_type = ${filter.type}` : sql``;
  const r = await tx.execute(sql`
    SELECT ${personColumns}
      FROM company_contacts p
      JOIN company_master c ON c.id = p.company_id
     WHERE p.tenant_id = ${tenantId}::uuid AND p.deleted_at IS NULL${type}
       AND (p.name ILIKE ${term} OR p.email ILIKE ${term} OR p.mobile ILIKE ${term} OR p.designation ILIKE ${term}${byNumber})
     ORDER BY lower(p.name), p.id
     LIMIT 50
  `);
  return r.rows as unknown as PersonRow[];
}

export type MoveRow = {
  id: string;
  contactId: string;
  personName: string;
  companyId: string;
  companyName: string;
  nowAt: string;
  designation: string | null;
  branch: string | null;
  department: string | null;
  mobile: string | null;
  email: string | null;
  fromDate: string | null;
  toDate: string;
};

/** The companies a person has left, or the people who have left a company — latest first. */
async function moves(tx: Tx, tenantId: string, where: SQL): Promise<MoveRow[]> {
  const r = await tx.execute(sql`
    SELECT m.id, m.contact_id AS "contactId", p.name AS "personName", m.company_id AS "companyId", c.name AS "companyName",
           now_c.name AS "nowAt", m.designation, m.branch, m.department, m.mobile, m.email,
           to_char(m.from_date, 'YYYY-MM-DD') AS "fromDate", to_char(m.to_date, 'YYYY-MM-DD') AS "toDate"
      FROM company_contact_moves m
      JOIN company_contacts p ON p.id = m.contact_id AND p.deleted_at IS NULL
      JOIN company_master c ON c.id = m.company_id
      JOIN company_master now_c ON now_c.id = p.company_id
     WHERE m.tenant_id = ${tenantId}::uuid AND ${where}
     ORDER BY m.to_date DESC, m.created_at DESC
  `);
  return r.rows as unknown as MoveRow[];
}

export const personHistory = (tx: Tx, tenantId: string, contactId: string) =>
  moves(tx, tenantId, sql`m.contact_id = ${contactId}::uuid`);

/** People who used to work at the company and are not there now. */
export const companyLeavers = (tx: Tx, tenantId: string, companyId: string) =>
  moves(tx, tenantId, sql`m.company_id = ${companyId}::uuid AND p.company_id <> ${companyId}::uuid`);

/**
 * The same person must not be added twice — at a second company it would lose
 * their history. Matched on the name together with the mobile or the email.
 */
async function assertNotAlreadyThere(tx: Tx, tenantId: string, p: PersonEdit, exceptId?: string) {
  const mobile = mobileKey(p.mobile);
  if (mobile.length < 10 && !p.email) return;
  const r = await tx.execute(sql`
    SELECT c.name AS company_name
      FROM company_contacts x
      JOIN company_master c ON c.id = x.company_id
     WHERE x.tenant_id = ${tenantId}::uuid AND x.deleted_at IS NULL AND lower(x.name) = lower(${p.name})
       AND (${exceptId ?? null}::uuid IS NULL OR x.id <> ${exceptId ?? null}::uuid)
       AND ((${mobile.length === 10} AND right(regexp_replace(coalesce(x.mobile, ''), '[^0-9]', '', 'g'), 10) = ${mobile})
         OR (${p.email}::text IS NOT NULL AND lower(x.email) = ${p.email}::text))
     LIMIT 1
  `);
  const hit = r.rows[0] as { company_name: string } | undefined;
  if (hit) {
    throw refuse(
      `${p.name} is already listed at ${hit.company_name} with this mobile or email. If they have moved, open them and use "Change company".`,
      409,
    );
  }
}

export async function createPerson(tx: Tx, actor: Actor, input: PersonInput): Promise<PersonRow> {
  const company = await getCompany(tx, actor.tenantId, input.companyId);
  if (!company) throw refuse("Company not found", 404);
  await assertNotAlreadyThere(tx, actor.tenantId, input);
  const [made] = await tx
    .insert(companyContacts)
    .values({ ...input, tenantId: actor.tenantId, createdBy: actor.userId })
    .returning({ id: companyContacts.id });
  await audit(tx, actor, "company_contact.create", "company_contact", made.id, { name: input.name, company: company.name });
  return (await getPerson(tx, actor.tenantId, made.id))!;
}

export async function createPeople(tx: Tx, actor: Actor, companyId: string, people: PersonEdit[]): Promise<number> {
  for (const p of people) await createPerson(tx, actor, { ...p, companyId });
  return people.length;
}

export async function updatePerson(tx: Tx, actor: Actor, id: string, input: PersonEdit): Promise<PersonRow> {
  const current = await getPerson(tx, actor.tenantId, id);
  if (!current) throw refuse("Employee not found", 404);
  await assertNotAlreadyThere(tx, actor.tenantId, input, id);
  await tx
    .update(companyContacts)
    .set({ ...input, updatedAt: new Date() })
    .where(and(eq(companyContacts.id, id), eq(companyContacts.tenantId, actor.tenantId)));
  await audit(tx, actor, "company_contact.update", "company_contact", id, { name: input.name });
  return (await getPerson(tx, actor.tenantId, id))!;
}

/** Change of company: what they were at the old one is written to the history first. */
export async function movePerson(tx: Tx, actor: Actor, id: string, input: MoveInput): Promise<PersonRow> {
  const current = await getPerson(tx, actor.tenantId, id);
  if (!current) throw refuse("Employee not found", 404);
  if (current.companyId === input.companyId) throw refuse(`They are already at ${current.companyName}. Choose another company.`);
  const next = await getCompany(tx, actor.tenantId, input.companyId);
  if (!next) throw refuse("Company not found", 404);
  if (current.joinedOn && input.movedOn < current.joinedOn) {
    throw refuse(`The change cannot be dated before they joined ${current.companyName}.`);
  }

  await tx.insert(companyContactMoves).values({
    tenantId: actor.tenantId,
    contactId: id,
    companyId: current.companyId,
    designation: current.designation,
    branch: current.branch,
    department: current.department,
    mobile: current.mobile,
    email: current.email,
    fromDate: current.joinedOn,
    toDate: input.movedOn,
    createdBy: actor.userId,
  });
  const { movedOn, ...now } = input;
  await tx
    .update(companyContacts)
    .set({ ...now, joinedOn: movedOn, updatedAt: new Date() })
    .where(and(eq(companyContacts.id, id), eq(companyContacts.tenantId, actor.tenantId)));
  await audit(tx, actor, "company_contact.move", "company_contact", id, {
    name: current.name, from: current.companyName, to: next.name, movedOn,
  });
  return (await getPerson(tx, actor.tenantId, id))!;
}

/** Soft delete. Their meetings and tasks stay in Meetings and Tasks. */
export async function deletePerson(tx: Tx, actor: Actor, id: string): Promise<void> {
  const current = await getPerson(tx, actor.tenantId, id);
  if (!current) throw refuse("Employee not found", 404);
  await tx
    .update(companyContacts)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(companyContacts.id, id), eq(companyContacts.tenantId, actor.tenantId)));
  await audit(tx, actor, "company_contact.delete", "company_contact", id, { name: current.name, company: current.companyName });
}

/* ── Notes ─────────────────────────────────────────────────────────────── */

export type NoteRow = { id: string; body: string; createdByName: string | null; createdAt: string };

export async function personNotes(tx: Tx, tenantId: string, contactId: string): Promise<NoteRow[]> {
  const r = await tx.execute(sql`
    SELECT n.id, n.body, u.name AS "createdByName", n.created_at AS "createdAt"
      FROM company_contact_notes n
      LEFT JOIN users u ON u.id = n.created_by
     WHERE n.contact_id = ${contactId}::uuid AND n.tenant_id = ${tenantId}::uuid
     ORDER BY n.created_at DESC
  `);
  return (r.rows as unknown as Array<Omit<NoteRow, "createdAt"> & { createdAt: string | Date }>)
    .map((n) => ({ ...n, createdAt: new Date(n.createdAt).toISOString() }));
}

export async function addNote(tx: Tx, actor: Actor, contactId: string, body: string): Promise<void> {
  if (!(await getPerson(tx, actor.tenantId, contactId))) throw refuse("Employee not found", 404);
  const [made] = await tx
    .insert(companyContactNotes)
    .values({ tenantId: actor.tenantId, contactId, body, createdBy: actor.userId })
    .returning({ id: companyContactNotes.id });
  await audit(tx, actor, "company_contact.note", "company_contact", contactId, { noteId: made.id });
}

export async function deleteNote(tx: Tx, actor: Actor, contactId: string, noteId: string): Promise<void> {
  if (!isUuid(contactId) || !isUuid(noteId)) throw refuse("Note not found", 404);
  const gone = await tx
    .delete(companyContactNotes)
    .where(and(
      eq(companyContactNotes.id, noteId),
      eq(companyContactNotes.contactId, contactId),
      eq(companyContactNotes.tenantId, actor.tenantId),
    ))
    .returning({ id: companyContactNotes.id });
  if (!gone.length) throw refuse("Note not found", 404);
  await audit(tx, actor, "company_contact.note_delete", "company_contact", contactId, { noteId });
}

/* ── Their meetings, tasks and follow-ups ──────────────────────────────── */

export type WorkTask = {
  id: string; title: string; type: string; status: string; dueAt: string | null; assignee: string | null;
};
export type WorkMeeting = {
  id: string; subject: string | null; meetingType: string; meetingDate: string; status: string; rmName: string | null;
};

/**
 * What the viewer may see of the person's work, under the Tasks and Meetings
 * modules' own rules. `null` = they have no access to that module at all.
 */
export async function personWork(
  tx: Tx,
  session: SessionUser,
  contactId: string,
): Promise<{ tasks: WorkTask[] | null; meetings: WorkMeeting[] | null }> {
  const cap = (c: Parameters<typeof can>[1]) => can(session.roles, c, session.permissions);

  let taskRows: WorkTask[] | null = null;
  if (cap("task.view.all") || cap("task.view.assigned")) {
    const r = await tx.execute(sql`
      SELECT t.id, t.title, t.type, t.status, t.due_at AS "dueAt", u.name AS assignee
        FROM tasks t
        LEFT JOIN users u ON u.id = t.assignee_id
       WHERE t.tenant_id = ${session.tenantId}::uuid AND t.company_contact_id = ${contactId}::uuid AND t.deleted_at IS NULL
         AND ${await taskScopeSql(tx, session, "t")}
       ORDER BY (t.status IN ('completed', 'cancelled')), t.due_at ASC NULLS LAST, t.created_at DESC
       LIMIT 500
    `);
    taskRows = (r.rows as unknown as Array<Omit<WorkTask, "dueAt"> & { dueAt: string | Date | null }>)
      .map((t) => ({ ...t, dueAt: t.dueAt ? new Date(t.dueAt).toISOString() : null }));
  }

  let meetingRows: WorkMeeting[] | null = null;
  if (cap("review_meeting.manage.all") || cap("review_meeting.manage.assigned")) {
    const r = await tx.execute(sql`
      SELECT m.id, m.subject, m.meeting_type AS "meetingType", m.meeting_date AS "meetingDate", m.status, u.name AS "rmName"
        FROM review_meetings m
        LEFT JOIN users u ON u.id = m.rm_id
       WHERE m.tenant_id = ${session.tenantId}::uuid AND m.company_contact_id = ${contactId}::uuid
         AND ${await meetingScopeSql(tx, session, "m")}
       ORDER BY m.meeting_date DESC
       LIMIT 500
    `);
    meetingRows = (r.rows as unknown as Array<Omit<WorkMeeting, "meetingDate"> & { meetingDate: string | Date }>)
      .map((m) => ({ ...m, meetingDate: new Date(m.meetingDate).toISOString() }));
  }

  return { tasks: taskRows, meetings: meetingRows };
}

/** The team, for the task and meeting forms on a person's page. */
export async function teamOptions(tx: Tx, tenantId: string): Promise<Array<{ id: string; name: string }>> {
  const r = await tx.execute(sql`
    SELECT id, name FROM users
     WHERE tenant_id = ${tenantId}::uuid AND deleted_at IS NULL AND COALESCE(status, 'active') = 'active'
       AND NOT ('platform_admin' = ANY(roles))
     ORDER BY lower(name)
  `);
  return r.rows as Array<{ id: string; name: string }>;
}
