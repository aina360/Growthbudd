/**
 * The calls to Microsoft: sign-in tokens and online meetings (Graph v1.0
 * /me/onlineMeetings). No database here. Every call gives up after 8 seconds.
 */
import type { TeamsConfig } from "./connection";
import { TEAMS_SCOPES, meetingRequest, type TeamsMeetingInput } from "./rules";

const LOGIN = "https://login.microsoftonline.com";
const GRAPH = "https://graph.microsoft.com/v1.0/me/onlineMeetings";
const TIMEOUT_MS = 8000;

/** Microsoft no longer accepts the saved sign-in (`reconnect`), or refused the call. */
export class TeamsError extends Error {
  constructor(message: string, public status = 0, public reconnect = false) {
    super(message);
  }
}

type App = Pick<TeamsConfig, "directoryId" | "clientId" | "clientSecret">;

export function teamsAuthUrl(app: App, redirectUri: string, state: string): string {
  const q = new URLSearchParams({
    client_id: app.clientId, response_type: "code", redirect_uri: redirectUri,
    response_mode: "query", scope: TEAMS_SCOPES.join(" "), state, prompt: "select_account",
  });
  return `${LOGIN}/${encodeURIComponent(app.directoryId)}/oauth2/v2.0/authorize?${q}`;
}

type Tokens = { accessToken: string; refreshToken: string | null; expiresAt: number; account: string | null };

async function token(app: App, form: Record<string, string>): Promise<Tokens> {
  const res = await fetch(`${LOGIN}/${encodeURIComponent(app.directoryId)}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, scope: TEAMS_SCOPES.join(" "), ...form }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof j.access_token !== "string") {
    const code = String(j.error ?? res.status);
    // A sign-in that ended, or an app secret that expired or was removed.
    throw new TeamsError(`Microsoft sign-in failed (${code})`, res.status, ["invalid_grant", "invalid_client", "interaction_required"].includes(code));
  }
  return {
    accessToken: j.access_token,
    refreshToken: typeof j.refresh_token === "string" ? j.refresh_token : null,
    expiresAt: Date.now() + (Number(j.expires_in) || 3600) * 1000,
    account: accountFrom(typeof j.id_token === "string" ? j.id_token : null),
  };
}

function accountFrom(idToken: string | null): string | null {
  try {
    const c = JSON.parse(Buffer.from((idToken ?? "").split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
    return String(c.preferred_username ?? c.upn ?? c.email ?? "") || null;
  } catch {
    return null;
  }
}

export const exchangeTeamsCode = (app: App, code: string, redirectUri: string) =>
  token(app, { grant_type: "authorization_code", code, redirect_uri: redirectUri });

export const refreshTeamsToken = (app: App, refreshToken: string) =>
  token(app, { grant_type: "refresh_token", refresh_token: refreshToken });

async function graph(accessToken: string, method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(`${GRAPH}${path}`, {
    method,
    headers: { authorization: `Bearer ${accessToken}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 204) return {};
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const e = (j.error ?? {}) as { code?: string; message?: string };
    throw new TeamsError(e.message || e.code || `Microsoft answered ${res.status}`, res.status);
  }
  return j;
}

/** A host Microsoft does not know is refused with the whole request: then it is sent without hosts. */
async function withHosts<T>(m: TeamsMeetingInput, send: (m: TeamsMeetingInput) => Promise<T>): Promise<T> {
  try {
    return await send(m);
  } catch (err) {
    if (!(err instanceof TeamsError) || !m.hosts.length || ![400, 404].includes(err.status)) throw err;
    return send({ ...m, hosts: [] });
  }
}

export async function createTeamsMeeting(accessToken: string, m: TeamsMeetingInput): Promise<{ id: string; url: string }> {
  const j = await withHosts(m, (x) => graph(accessToken, "POST", "", meetingRequest(x)));
  if (typeof j.id !== "string" || typeof j.joinWebUrl !== "string") throw new TeamsError("Microsoft gave no meeting link");
  return { id: j.id, url: j.joinWebUrl };
}

export async function updateTeamsMeeting(accessToken: string, id: string, m: TeamsMeetingInput): Promise<void> {
  await withHosts(m, (x) => graph(accessToken, "PATCH", `/${encodeURIComponent(id)}`, meetingRequest(x)));
}

export async function deleteTeamsMeeting(accessToken: string, id: string): Promise<void> {
  try {
    await graph(accessToken, "DELETE", `/${encodeURIComponent(id)}`);
  } catch (err) {
    // Already gone in Teams.
    if (!(err instanceof TeamsError) || err.status !== 404) throw err;
  }
}
