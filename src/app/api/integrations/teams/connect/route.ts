/** GET — the owner is sent to Microsoft's own sign-in page, with the firm's own app. */
import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { signState } from "@/lib/comms/oauth";
import { loadTeamsConfig } from "@/lib/integrations/teams/connection";
import { teamsAuthUrl } from "@/lib/integrations/teams/graph";
import { teamsFlagOn } from "@/lib/integrations/teams/links";
import { teamsOrigin, teamsRedirectUri } from "@/lib/integrations/teams/origin";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await requireSession();
  const origin = teamsOrigin(req);
  const back = (state: string) => NextResponse.redirect(new URL(`/dashboard/settings/integrations?teams=${state}`, origin));
  if (!session.roles.includes("owner") || !(await teamsFlagOn(session.tenantId))) return back("denied");
  const cfg = await withTenant(session.tenantId, (tx) => loadTeamsConfig(tx, session.tenantId));
  if (!cfg?.clientId || !cfg.clientSecret) return back("nocreds");
  const redirectUri = teamsRedirectUri(origin);
  const state = signState({ tenantId: session.tenantId, userId: session.userId, provider: "microsoft", scope: "tenant", redirectUri, iat: Date.now() });
  return NextResponse.redirect(teamsAuthUrl(cfg, redirectUri, state));
}
