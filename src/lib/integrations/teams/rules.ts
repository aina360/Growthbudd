/**
 * Microsoft Teams links on online meetings — the pure rules (no database, no
 * network), tested in tests/teams-meetings.test.ts.
 *
 * Firm flag `teamsMeetings` (We Care Freedom Wealth, 2026-12-30): an online
 * meeting saved with no link gets a Teams link of the firm's own Microsoft 365.
 */

export const TEAMS_MEETINGS_FLAG = "teamsMeetings";

/** What the signed-in Microsoft account is asked for: make its own online meetings, and stay connected. */
export const TEAMS_SCOPES = ["https://graph.microsoft.com/OnlineMeetings.ReadWrite", "offline_access", "openid", "profile", "email"];

/** The directory goes into a Microsoft address, so only an id or a domain name is taken. */
export function isDirectoryId(v: string): boolean {
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v) || /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(v);
}

export const isTeamsLink = (url: string | null | undefined): boolean =>
  /^https:\/\/([a-z0-9-]+\.)*teams\.(microsoft|live)\.com\//i.test((url ?? "").trim());

export type MeetingState = {
  status: string;
  meetingMode: string;
  locationOrLink: string | null;
  teamsMeetingId: string | null;
  meetingDate: Date;
};

export type TeamsStep = "create" | "update" | "delete" | "none";

/**
 * What the Teams side needs after a meeting was saved. Called off, or no longer
 * online: its Teams meeting goes. On, online and with no link: one is made,
 * unless its time has passed. `changed`: its time, title or people moved.
 */
export function teamsStep(m: MeetingState, changed: boolean, now = new Date()): TeamsStep {
  const online = m.meetingMode === "online";
  if (m.teamsMeetingId) {
    if (m.status === "cancelled" || !online) return "delete";
    return changed && ["scheduled", "confirmed"].includes(m.status) ? "update" : "none";
  }
  const on = ["scheduled", "confirmed"].includes(m.status);
  return online && on && !(m.locationOrLink ?? "").trim() && m.meetingDate.getTime() > now.getTime() ? "create" : "none";
}

/** Team members who host: only addresses in the connected account's own domain can be named as co-organisers. */
export function hostAddresses(emails: Array<string | null | undefined>, account: string | null): string[] {
  const domain = (account ?? "").split("@")[1]?.toLowerCase();
  if (!domain) return [];
  const own = (account ?? "").toLowerCase();
  return [...new Set(emails.map((e) => (e ?? "").trim().toLowerCase()).filter((e) => e.endsWith(`@${domain}`) && e !== own))];
}

export type TeamsMeetingInput = { subject: string; start: Date; minutes: number; hosts: string[] };

/**
 * The request Microsoft gets. With a host it knows, clients wait in the lobby
 * until that person lets them in; with none, nobody could, so all go straight in.
 */
export function meetingRequest(m: TeamsMeetingInput) {
  return {
    subject: m.subject,
    startDateTime: m.start.toISOString(),
    endDateTime: new Date(m.start.getTime() + Math.max(5, m.minutes) * 60_000).toISOString(),
    participants: { attendees: m.hosts.map((upn) => ({ upn, role: "coorganizer" })) },
    lobbyBypassSettings: { scope: m.hosts.length ? "organization" : "everyone" },
  };
}

/** The meeting's title in Teams: what the user typed, else its type. Never the client's name. */
export function teamsSubject(subject: string | null | undefined, meetingType: string): string {
  const s = (subject ?? "").trim();
  return s || meetingType.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
