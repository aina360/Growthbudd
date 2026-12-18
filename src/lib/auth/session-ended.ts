/**
 * "Your session has ended": which answers from the CRM's own API mean the
 * person's login is gone (expired, signed out elsewhere, revoked), as opposed to
 * a 401 that means something else (a wrong password at sign-in, a client's own
 * login, a webhook). Pure — `SessionEndedGuard` uses it, tests pin it.
 *
 * The two messages are what `middleware.ts` (token missing / expired) and
 * `requireSession` (revoked, signed out on a device) answer with.
 */

const SESSION_ENDED_ERRORS = new Set(["not authenticated", "session revoked"]);

/** Surfaces with their own sign-in or no person at all: never "your session ended". */
const OTHER_SURFACES = ["/api/auth/", "/api/public/", "/api/client/", "/api/super-admin/", "/api/webhooks/"];

export const SESSION_ENDED_TITLE = "Session ended";
export const SESSION_ENDED_MESSAGE =
  "Your login has ended, so this could not be saved. Please sign in again. Signing in opens in a new tab, "
  + "so what you typed on this page is kept — come back here and try again.";

export function isSessionEndedResponse(opts: { path: string; status: number; error?: unknown }): boolean {
  if (opts.status !== 401) return false;
  if (!opts.path.startsWith("/api/")) return false;
  if (OTHER_SURFACES.some((p) => opts.path.startsWith(p))) return false;
  return typeof opts.error === "string" && SESSION_ENDED_ERRORS.has(opts.error.trim().toLowerCase());
}

/** The path of a fetch() target when it is a call to this site, else null. */
export function sameSitePath(input: unknown, origin: string): string | null {
  try {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : (input as { url?: string })?.url;
    if (!raw) return null;
    const url = new URL(raw, origin);
    return url.origin === origin ? url.pathname : null;
  } catch {
    return null;
  }
}
