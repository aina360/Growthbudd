import type { NextRequest } from "next/server";

/** The address the browser used: behind the proxy req.url is the container's own. */
export function teamsOrigin(req: NextRequest): string {
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "";
  if (!host) return req.nextUrl.origin;
  const proto = req.headers.get("x-forwarded-proto") ?? (/^(localhost|127\.0\.0\.1)/i.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

export const teamsRedirectUri = (origin: string) => `${origin}/api/integrations/teams/callback`;
