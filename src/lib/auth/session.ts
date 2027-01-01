/**
 * Node-side session helpers. Reads the session JWT from the request and (for
 * authenticated reads) enforces server-side revocation.
 *
 * Cookie name: `mfd_session`
 * Algorithm:   HS256 over the NEXTAUTH_SECRET env var
 * Payload:     { userId, tenantId, branchId?, roles[], email, name, iat, exp }
 * TTL:         8 hours sliding (refreshed on every request via middleware)
 *
 * The Edge-safe sign/verify primitives + the SessionUser shape live in
 * `./jwt` (so `src/middleware.ts` can import them without pulling `pg` into
 * the Edge bundle). This module re-exports them so the ~250 callers of
 * `@/lib/auth/session` keep working unchanged, and adds the Node-only pieces:
 * getSession / requireSession (which run the DB-backed revocation check) plus
 * the dev escape hatch.
 */

import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  SESSION_COOKIE,
  ADMIN_SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  signSession,
  verifySession,
  sessionCookieForPath,
  type SessionUser,
} from "./jwt";
import { isSessionOrDeviceRevoked } from "./revocation";
import { applyInsuranceLine } from "./insurance-line";
import { withSharedClientBook } from "./shared-book";
import { openActorSlot } from "@/lib/tenant-context";

// Re-export the Edge-safe surface so existing `@/lib/auth/session` imports
// (signSession in the auth routes, verifySession/SESSION_COOKIE, the type) are
// unaffected by the jwt.ts split.
export { SESSION_COOKIE, ADMIN_SESSION_COOKIE, SESSION_TTL_SECONDS, signSession, verifySession };
export type { SessionUser };

/**
 * Server-side session read. Use from server components, server actions, API
 * route handlers, and worker code (workers must pass tenantId explicitly —
 * this function will throw because there's no request context).
 *
 * Returns null if no session, OR if the session has been REVOKED
 * (offboarding / forced logout / password reset stamped
 * users.sessions_invalid_after after the token was issued).
 *
 * Caller decides whether null is an error (requireSession turns it into 401).
 */
export const getSession = cache(async (): Promise<SessionUser | null> => {
  // React.cache() memoizes this for the lifetime of a single server render, so
  // the ~250 callers (layout + page + nested server components) resolve the
  // session ONCE per request instead of re-parsing the header + re-running the
  // revocation check on every call. No behaviour change — the request's session
  // is immutable within the request.
  const session = await readSession();
  if (!session) return null;

  // Revocation gate: the account (offboarding / forced logout / password reset)
  // and the device ("log out this device"), plus the last-seen touch for
  // presence — one transaction (revocation.ts). Platform-admin sessions live
  // under the platform tenant; the lookup is tenant-scoped and works the same
  // for them. A token with no iat (legacy) or no sid is treated as revoked.
  let line: string | null = null;
  const revoked = await isSessionOrDeviceRevoked({
    userId: session.userId,
    tenantId: session.tenantId,
    iatSeconds: session.iat,
    sid: session.sid,
    onAccount: (account) => { line = account.insuranceLine; },
  });
  if (revoked) return null;
  await applyInsuranceLine(session, line);

  // Middleware overwrites x-pathname with the actual request URL. Apply the
  // mobile parent-record boundary once per request, including nested routes.
  if (session.mobile) {
    const pathname = (await headers()).get("x-pathname") ?? "";
    const { assertMobileRecordPath } = await import("@/lib/mobile/record-access");
    await assertMobileRecordPath(session, pathname);
  }

  return withSharedClientBook(session);
});

/**
 * Verify the actual credential on every Node request. Internal identity headers
 * are never credentials, including on routes that bypass Edge authentication.
 */
async function readSession(): Promise<SessionUser | null> {
  // Pick the cookie that matches the current surface (admin console vs MFD app)
  // so the fallback reads the same session the middleware resolved. Defaults to
  // the MFD cookie when the path is unknown (e.g. outside request context).
  let cookieName = SESSION_COOKIE;
  try {
    const h = await headers();
    // Mobile Bearer fallback: routes under a PUBLIC middleware prefix (/api/auth/*)
    // don't get x-mfd-session injected and the app has no cookie jar — so verify
    // the Authorization: Bearer <jwt> here. Same signed session, just a different
    // transport (mirrors the /api/auth/refresh handler).
    const authz = h.get("authorization");
    const bearer = authz?.startsWith("Bearer ") ? authz.slice(7).trim() : null;
    if (bearer) {
      const s = await verifySession(bearer);
      if (s) return { ...s, mobile: true };
    }
    const pathname = h.get("x-pathname");
    if (pathname) cookieName = sessionCookieForPath(pathname);
  } catch {
    // headers() throws outside request context — fall through to cookie path
  }
  try {
    const c = await cookies();
    const token = c.get(cookieName)?.value;
    if (token) return await verifySession(token);
    const h = await headers();
    if (h.get("x-pathname")?.startsWith("/api/content-library")) {
      const alternate = c.get(ADMIN_SESSION_COOKIE)?.value;
      if (alternate) return await verifySession(alternate);
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Server-side helper that throws if no session. Use in API routes that
 * absolutely require auth — turns a missing OR revoked session into a clean 401.
 */
export function requireSession(): Promise<SessionUser> {
  // Opened before any await, so the route that awaits this inherits it and its
  // database writes are credited to this person (lib/tenant-context.ts).
  const signedIn = openActorSlot();
  return getSession().then((session) => {
    if (!session) throw new AuthError("not authenticated", 401);
    signedIn(session.userId, session.tenantId);
    return session;
  });
}

/**
 * requireSession for LAYOUTS and PAGES. Middleware can only check the token's
 * signature (Edge, no DB), so a token that was revoked server-side — an owner
 * changing this user's access, a password reset, "log out this device", an
 * offboarding — still reaches the render. There requireSession's throw escaped
 * every error boundary and the user got the global "The app hit a problem"
 * screen instead of the login form. Send them to /login?next=… instead; the
 * middleware lets that bounce render the form rather than ping-pong back.
 * API routes keep requireSession: they must answer 401, not redirect.
 */
export async function requirePageSession(): Promise<SessionUser> {
  const session = await getSession();
  if (session) return session;
  let next = "/dashboard";
  try {
    const p = (await headers()).get("x-pathname");
    if (p && p.startsWith("/") && !p.startsWith("//")) next = p;
  } catch {
    /* no request context — keep the default */
  }
  redirect(`/login?next=${encodeURIComponent(next)}`);
}

export class AuthError extends Error {
  constructor(message: string, public status = 401) {
    super(message);
  }
}

/**
 * Demo helper: returns a fake session for development when NO_AUTH=1.
 * NEVER use this in production — it bypasses tenant isolation. The guard
 * below makes the function throw rather than return a fake session if it's
 * ever invoked from a production build, so an accidentally-set NO_AUTH env
 * var can't hand any visitor an owner+rm+compliance session.
 */
export function devSession(): SessionUser {
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "devSession() called in production — this would bypass tenant isolation"
    );
  }
  // Defaults point at the seeded demo owner (the tenant that holds the demo
  // book) so tenant-scoped reads render populated. Overridable via DEMO_* env
  // vars when the DB is reseeded with fresh ids. Kept in sync with the inline
  // NO_AUTH session in src/middleware.ts.
  return {
    userId: process.env.DEMO_USER_ID ?? "c59fb71f-2bc9-426d-a7b4-8d59cad5481b",
    tenantId: process.env.DEMO_TENANT_ID ?? "3a8231bb-8ff2-4f49-bcca-bb41857c5be2",
    branchId: process.env.DEMO_BRANCH_ID ?? "cfdc80f1-e03f-414f-bab5-460967f524a5",
    roles: ["owner", "rm", "compliance"],
    email: "owner@demo.in",
    name: "Rajesh Demo (Owner)",
  };
}
