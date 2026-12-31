/**
 * Teams links on the CRM's meetings. Microsoft is always called with no
 * database transaction open, and a failure never stops a meeting being saved:
 * the caller gets `error`, one sentence for the person who saved it.
 *
 *   prepareTeamsLink   before a new meeting is written (so its event, notices
 *                      and reminder carry the link)
 *   syncTeamsMeeting   after one was changed: moved, called off, made online
 */
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { loadTenantLicense } from "@/lib/auth/license";
import { isConnected, loadTeamsConfig, saveTeamsConfig } from "./connection";
import { createTeamsMeeting, deleteTeamsMeeting, refreshTeamsToken, TeamsError, updateTeamsMeeting } from "./graph";
import { hostAddresses, isTeamsLink, TEAMS_MEETINGS_FLAG, teamsStep, teamsSubject } from "./rules";

export async function teamsFlagOn(tenantId: string): Promise<boolean> {
  return (await loadTenantLicense(tenantId)).featureFlags?.[TEAMS_MEETINGS_FLAG] === true;
}

type Access = { token: string; account: string | null };
const cache = new Map<string, Access & { until: number; from: string }>();

/** A usable access token, or null when the firm has the flag off or is not connected. */
export async function teamsAccess(tenantId: string): Promise<Access | null> {
  if (!(await teamsFlagOn(tenantId))) return null;
  const cfg = await withTenant(tenantId, (tx) => loadTeamsConfig(tx, tenantId));
  if (!isConnected(cfg)) return null;
  // Tied to the saved app and account, so a reconnect elsewhere is never answered from the old one.
  const from = `${cfg.directoryId}|${cfg.clientId}|${cfg.account ?? ""}`;
  const hit = cache.get(tenantId);
  if (hit && hit.from === from && hit.until > Date.now() + 60_000) return hit;
  try {
    const t = await refreshTeamsToken(cfg, cfg.refreshToken);
    if (t.refreshToken && t.refreshToken !== cfg.refreshToken) {
      await withTenant(tenantId, (tx) => saveTeamsConfig(tx, tenantId, { ...cfg, refreshToken: t.refreshToken! }));
    }
    const access = { token: t.accessToken, account: cfg.account ?? t.account };
    cache.set(tenantId, { ...access, until: t.expiresAt, from });
    return access;
  } catch (err) {
    if (err instanceof TeamsError && err.reconnect) {
      await withTenant(tenantId, (tx) => saveTeamsConfig(tx, tenantId, { ...cfg, needsReconnect: true }));
    }
    throw err;
  }
}

/** One sentence for the person who saved the meeting; the detail goes to the log. */
function say(err: unknown, what: string): string {
  console.error(`[teams] ${what}:`, err instanceof Error ? err.message : err);
  return err instanceof TeamsError && err.reconnect
    ? "the Teams connection has expired — the owner can reconnect it in Settings → Integrations"
    : "Teams did not answer";
}

async function hostsOf(tenantId: string, userIds: string[], account: string | null): Promise<string[]> {
  if (!userIds.length) return [];
  const r = await withTenant(tenantId, (tx) => tx.execute(sql`
    SELECT email FROM users WHERE tenant_id = ${tenantId}::uuid AND status = 'active'
       AND id IN (${sql.join(userIds.map((u) => sql`${u}::uuid`), sql`, `)})`));
  return hostAddresses((r.rows as Array<{ email: string | null }>).map((x) => x.email), account);
}

export type NewMeetingForTeams = {
  meetingMode: string; status: string; locationOrLink?: string | null; meetingDate: string; durationMinutes: number;
  subject?: string | null; meetingType: string;
  rmId?: string | null; investorId?: string | null; leadId?: string | null; coAttendeeIds?: string[];
};
export type PreparedLink = { link?: { id: string; url: string }; error?: string };

export async function prepareTeamsLink(tenantId: string, userId: string, m: NewMeetingForTeams): Promise<PreparedLink> {
  const start = new Date(m.meetingDate);
  const step = teamsStep({ status: m.status, meetingMode: m.meetingMode, locationOrLink: m.locationOrLink ?? null, teamsMeetingId: null, meetingDate: start }, false);
  if (step !== "create") return {};
  try {
    const access = await teamsAccess(tenantId);
    if (!access) return {};
    // The same default as createMeeting: the RM picked, else the client's RM or the lead's owner, else the user.
    const rmId = m.rmId ?? await withTenant(tenantId, async (tx) => {
      if (!m.investorId && !m.leadId) return null;
      const r = m.investorId
        ? await tx.execute(sql`SELECT rm_id AS id FROM investors WHERE tenant_id = ${tenantId}::uuid AND id = ${m.investorId}::uuid`)
        : await tx.execute(sql`SELECT owner_id AS id FROM leads WHERE tenant_id = ${tenantId}::uuid AND id = ${m.leadId}::uuid`);
      return (r.rows[0] as { id?: string | null } | undefined)?.id ?? null;
    }) ?? userId;
    const hosts = await hostsOf(tenantId, [...new Set([rmId, userId, ...(m.coAttendeeIds ?? [])])], access.account);
    return { link: await createTeamsMeeting(access.token, { subject: teamsSubject(m.subject, m.meetingType), start, minutes: m.durationMinutes, hosts }) };
  } catch (err) {
    return { error: say(err, "new link") };
  }
}

/** The meeting was not saved after all (a clash, an error): its Teams meeting goes. */
export async function dropTeamsLink(tenantId: string, id: string): Promise<void> {
  try {
    const access = await teamsAccess(tenantId);
    if (access) await deleteTeamsMeeting(access.token, id);
  } catch (err) {
    say(err, "unused link");
  }
}

type Row = {
  status: string; meeting_mode: string; location_or_link: string | null; teams_meeting_id: string | null; meeting_date: string | Date;
  duration_minutes: string | null; subject: string | null; meeting_type: string; rm_id: string | null; attendees: unknown;
};

/** `link`: the meeting's link after this, when it changed (null: it has none now). */
export async function syncTeamsMeeting(tenantId: string, meetingId: string, changed: boolean): Promise<{ link?: string | null; error?: string }> {
  try {
    if (!(await teamsFlagOn(tenantId))) return {};
    const m = await withTenant(tenantId, async (tx) => (await tx.execute(sql`
      SELECT status, meeting_mode, location_or_link, teams_meeting_id, meeting_date, duration_minutes, subject, meeting_type, rm_id, attendees
        FROM review_meetings WHERE tenant_id = ${tenantId}::uuid AND id = ${meetingId}::uuid`)).rows[0] as Row | undefined);
    if (!m) return {};
    const start = new Date(m.meeting_date);
    const step = teamsStep({ status: m.status, meetingMode: m.meeting_mode, locationOrLink: m.location_or_link, teamsMeetingId: m.teams_meeting_id, meetingDate: start }, changed);
    if (step === "none") return {};
    const access = await teamsAccess(tenantId);
    if (!access) return {};

    if (step === "delete") {
      await deleteTeamsMeeting(access.token, m.teams_meeting_id!);
      // Its link opens nothing now; a link typed over it stays.
      const link = isTeamsLink(m.location_or_link) ? null : m.location_or_link;
      await withTenant(tenantId, (tx) => tx.execute(sql`
        UPDATE review_meetings SET teams_meeting_id = NULL, location_or_link = ${link}, updated_at = now()
         WHERE tenant_id = ${tenantId}::uuid AND id = ${meetingId}::uuid AND teams_meeting_id = ${m.teams_meeting_id}`));
      return { link };
    }

    const people = (Array.isArray(m.attendees) ? m.attendees : []) as Array<{ kind?: string; refId?: string }>;
    const ids = [m.rm_id, ...people.filter((a) => a.kind === "user").map((a) => a.refId)].filter((x): x is string => !!x);
    const input = {
      subject: teamsSubject(m.subject, m.meeting_type), start, minutes: Number(m.duration_minutes) || 30,
      hosts: await hostsOf(tenantId, [...new Set(ids)], access.account),
    };
    if (step === "update") {
      await updateTeamsMeeting(access.token, m.teams_meeting_id!, input);
      return {};
    }
    const made = await createTeamsMeeting(access.token, input);
    const saved = await withTenant(tenantId, (tx) => tx.execute(sql`
      UPDATE review_meetings SET teams_meeting_id = ${made.id}, location_or_link = ${made.url}, updated_at = now()
       WHERE tenant_id = ${tenantId}::uuid AND id = ${meetingId}::uuid AND teams_meeting_id IS NULL AND COALESCE(btrim(location_or_link), '') = ''
       RETURNING id`));
    if (saved.rows.length) return { link: made.url };
    // Somebody saved a link meanwhile: theirs stays.
    await deleteTeamsMeeting(access.token, made.id);
    return {};
  } catch (err) {
    return { error: say(err, "sync") };
  }
}

/** Many at once (the list's bulk actions): only meetings that have a Teams meeting, five at a time. */
export async function syncTeamsMeetings(tenantId: string, ids: string[], changed: boolean): Promise<void> {
  if (!ids.length || !(await teamsFlagOn(tenantId))) return;
  const r = await withTenant(tenantId, (tx) => tx.execute(sql`
    SELECT id FROM review_meetings WHERE tenant_id = ${tenantId}::uuid AND teams_meeting_id IS NOT NULL
       AND id IN (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`));
  const rows = (r.rows as Array<{ id: string }>).map((x) => x.id);
  for (let i = 0; i < rows.length; i += 5) await Promise.all(rows.slice(i, i + 5).map((id) => syncTeamsMeeting(tenantId, id, changed)));
}
