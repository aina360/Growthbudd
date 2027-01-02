/**
 * Meetings → Team (We Care, 2027-01-02; flag `meetingTeamFilter`): a branch head picks one member of
 * their team, or All, and the page shows those meetings. It only narrows what they may already see.
 * The team is their desk (a sub-team inside a branch, e.g. Anand 2) when they are on one, else their
 * branch. Every list of people on the page then offers that team alone.
 * A person's meetings are the ones they own and the ones they attend, as on the RM filter.
 */

import { sql, type SQL } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import type { FilterFieldOptions } from "@/lib/filter/options";
import { loadTenantLicense } from "@/lib/auth/license";
import { isBranchScoped } from "@/lib/leads/access";
import { uuidList } from "@/lib/metrics/scope";
import { teamChips, type TeamChip, type TeamPerson } from "@/lib/team-strip";
import { attendeeIsAnyUser, hasUserAttendee } from "./attendees";

export const MEETING_TEAM_FLAG = "meetingTeamFilter";

export type MeetingTeam = {
  people: TeamPerson[];
  /** The member picked; null = All. */
  selected: string | null;
  /** The meetings to show, over `review_meetings m`. */
  cond: SQL;
  /** The whole team's meetings, whoever is picked. */
  teamCond: SQL;
};

/** Meetings owned or attended by any of these people, over `review_meetings m`. */
const ofPeople = (ids: string[]): SQL =>
  ids.length ? sql`(m.rm_id IN (${uuidList(ids)}) OR ${attendeeIsAnyUser(ids)})` : sql`FALSE`;

/** Null unless the viewer is a branch head of a firm with the switch. `picked` is the page's `?team=`. */
export async function meetingTeam(tx: any, session: SessionUser, picked: string | null | undefined): Promise<MeetingTeam | null> {
  if (!isBranchScoped(session)) return null;
  const license = await loadTenantLicense(session.tenantId, session.roles);
  if (license.featureFlags?.[MEETING_TEAM_FLAG] !== true) return null;
  const r = await tx.execute(sql`
    SELECT u.id::text AS id, u.name, u.status, u.roles FROM users u
      JOIN users me ON me.id = ${session.userId}::uuid AND me.tenant_id = u.tenant_id
     WHERE u.tenant_id = ${session.tenantId}::uuid AND u.branch_id = ${session.branchId}::uuid
       AND (me.desk_id IS NULL OR u.desk_id = me.desk_id)
  `);
  const people = r.rows as TeamPerson[];
  // Anyone outside the team in the address reads as All.
  const selected = picked && people.some((p) => p.id === picked) ? picked : null;
  const teamCond = ofPeople(people.map((p) => p.id));
  return { people, selected, cond: selected ? ofPeople([selected]) : teamCond, teamCond };
}

/** The Advanced filter's person lists, cut to the team (a meeting they attend may be another RM's). */
export function onlyTeamPeople(options: FilterFieldOptions, people: TeamPerson[]): FilterFieldOptions {
  const ids = new Set(people.map((p) => p.id));
  const names = new Set(people.map((p) => p.name));
  const out = { ...options };
  if (out.rm_id) out.rm_id = out.rm_id.filter((o) => ids.has(o.value));
  if (out.rm_name) out.rm_name = out.rm_name.filter((o) => names.has(o.value));
  return out;
}

type ScheduledRow = { rm_id: string | null; attendees: unknown };

/** How many of these meetings each person owns or attends. */
export function countByMember(ids: string[], rows: ScheduledRow[]): Map<string, number> {
  return new Map(ids.map((id) => [id, rows.filter((m) => m.rm_id === id || hasUserAttendee(m.attendees, id)).length]));
}

/** The dropdown: each member with their scheduled (or confirmed) meetings, and All's total. */
export async function meetingTeamOptions(
  tx: any, session: SessionUser, team: MeetingTeam, visible: SQL,
): Promise<{ total: number; members: TeamChip[] }> {
  const ids = team.people.map((p) => p.id);
  const r = await tx.execute(sql`
    SELECT m.rm_id::text AS rm_id, m.attendees FROM review_meetings m
     WHERE m.tenant_id = ${session.tenantId}::uuid AND m.status IN ('scheduled','confirmed')
       AND ${visible} AND ${ofPeople(ids)}
  `);
  const rows = r.rows as ScheduledRow[];
  // All counts a meeting once however many of the team are in it.
  return { total: rows.length, members: teamChips(team.people, countByMember(ids, rows)) };
}
