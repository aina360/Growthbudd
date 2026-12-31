/** GET — Microsoft sends the owner back here; the sign-in is kept on the firm's Teams connection. */
import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { clientMetaFromHeaders, recordAudit } from "@/lib/audit";
import { requireSession } from "@/lib/auth/session";
import { verifyState } from "@/lib/comms/oauth";
import { loadTeamsConfig, saveTeamsConfig } from "@/lib/integrations/teams/connection";
import { exchangeTeamsCode } from "@/lib/integrations/teams/graph";
import { teamsFlagOn } from "@/lib/integrations/teams/links";
import { teamsOrigin, teamsRedirectUri } from "@/lib/integrations/teams/origin";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await requireSession();
  const origin = teamsOrigin(req);
  const back = (state: string) => NextResponse.redirect(new URL(`/dashboard/settings/integrations?teams=${state}`, origin));
  if (!session.roles.includes("owner") || !(await teamsFlagOn(session.tenantId))) return back("denied");

  // Only the person who started it, for the firm they started it for.
  const state = verifyState(req.nextUrl.searchParams.get("state") ?? "");
  const code = req.nextUrl.searchParams.get("code");
  const redirectUri = teamsRedirectUri(origin);
  if (!code || !state || state.tenantId !== session.tenantId || state.userId !== session.userId || state.redirectUri !== redirectUri) return back("error");

  const cfg = await withTenant(session.tenantId, (tx) => loadTeamsConfig(tx, session.tenantId));
  if (!cfg?.clientId || !cfg.clientSecret) return back("nocreds");
  try {
    const t = await exchangeTeamsCode(cfg, code, redirectUri);
    if (!t.refreshToken) return back("error");
    await withTenant(session.tenantId, async (tx) => {
      await saveTeamsConfig(tx, session.tenantId, { ...cfg, refreshToken: t.refreshToken!, account: t.account, needsReconnect: false });
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "integration.teams.connect",
        entityType: "tenant", entityId: session.tenantId, after: { account: t.account }, ...clientMetaFromHeaders(req.headers),
      });
    });
  } catch (err) {
    console.error("[teams] sign-in was not completed:", err instanceof Error ? err.message : err);
    return back("error");
  }
  return back("connected");
}
