/**
 * The firm's Microsoft Teams connection (Settings → Integrations → Microsoft Teams).
 *
 *   GET   is it connected — any team member, for the meeting forms; the owner also gets the details
 *   POST  { action: "save", directoryId, clientId, clientSecret } | { action: "test" } | { action: "disconnect" }  (owner)
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { clientMetaFromHeaders, recordAudit } from "@/lib/audit";
import { requireSession } from "@/lib/auth/session";
import { clearTeamsConnection, isConnected, loadTeamsConfig, saveTeamsConfig } from "@/lib/integrations/teams/connection";
import { createTeamsMeeting, deleteTeamsMeeting, TeamsError } from "@/lib/integrations/teams/graph";
import { teamsAccess, teamsFlagOn } from "@/lib/integrations/teams/links";
import { isDirectoryId } from "@/lib/integrations/teams/rules";

export const dynamic = "force-dynamic";

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save"),
    directoryId: z.string().trim().max(200).refine(isDirectoryId, "Enter the Directory (tenant) ID"),
    clientId: z.string().trim().uuid("Enter the Application (client) ID"),
    clientSecret: z.string().trim().min(8, "Enter the client secret's Value").max(300),
  }),
  z.object({ action: z.literal("test") }),
  z.object({ action: z.literal("disconnect") }),
]);

export async function GET() {
  try {
    const session = await requireSession();
    if (!(await teamsFlagOn(session.tenantId))) return NextResponse.json({ enabled: false, connected: false });
    const cfg = await withTenant(session.tenantId, (tx) => loadTeamsConfig(tx, session.tenantId));
    const base = { enabled: true, connected: isConnected(cfg) };
    if (!session.roles.includes("owner")) return NextResponse.json(base);
    return NextResponse.json({
      ...base,
      hasCredentials: !!cfg?.clientId && !!cfg.clientSecret,
      needsReconnect: cfg?.needsReconnect === true,
      account: cfg?.account ?? null,
      directoryId: cfg?.directoryId ?? null,
      clientId: cfg?.clientId ?? null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    if (!session.roles.includes("owner")) return NextResponse.json({ error: "Only the firm owner can configure integrations." }, { status: 403 });
    if (!(await teamsFlagOn(session.tenantId))) return NextResponse.json({ error: "Teams links are not switched on for this firm." }, { status: 403 });
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid body" }, { status: 400 });
    const body = parsed.data;

    if (body.action === "test") {
      try {
        const access = await teamsAccess(session.tenantId);
        if (!access) return NextResponse.json({ error: "Connect the Microsoft account first." }, { status: 400 });
        const made = await createTeamsMeeting(access.token, { subject: "Aina connection test", start: new Date(Date.now() + 86_400_000), minutes: 15, hosts: [] });
        await deleteTeamsMeeting(access.token, made.id);
        return NextResponse.json({ ok: true });
      } catch (err) {
        if (err instanceof TeamsError) return NextResponse.json({ error: err.message }, { status: 502 });
        throw err;
      }
    }

    await withTenant(session.tenantId, async (tx) => {
      // A new app needs a new sign-in, so the old one is not kept.
      if (body.action === "save") await saveTeamsConfig(tx, session.tenantId, { directoryId: body.directoryId, clientId: body.clientId, clientSecret: body.clientSecret });
      else await clearTeamsConnection(tx, session.tenantId);
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: `integration.teams.${body.action}`,
        entityType: "tenant", entityId: session.tenantId, ...clientMetaFromHeaders(req.headers),
      });
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
