/** A firm's mailbox on Microsoft 365, signed in with the firm's own Microsoft app; Microsoft is faked. */
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;
let session: any = null;
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => session, getSession: async () => session }));

describe.skipIf(!TEST_DB)("Microsoft 365 mailbox", () => {
  const [firm, other, owner, rm] = Array.from({ length: 4 }, () => randomUUID());
  const clientId = randomUUID();
  const host = { host: "crm.test", "x-forwarded-proto": "https" };
  const callback = "https://crm.test/api/settings/integrations/mailbox/oauth/microsoft/callback";
  let db: typeof import("@/db/client");
  let asked: Array<{ path: string; form: URLSearchParams }> = [];
  const q = async (t: any) => (await db.withSystem((tx) => tx.execute(t))).rows as any[];
  const saveApp = async (t: string, clientSecret: string) => {
    const { saveTeamsConfig } = await import("@/lib/integrations/teams/connection");
    await db.withTenant(t, (tx) => saveTeamsConfig(tx, t, { directoryId: "firm.in", clientId, clientSecret }));
  };
  const go = async (step: "start" | "callback", query: string) => {
    const { NextRequest } = await import("next/server");
    const { GET } = step === "start"
      ? await import("@/app/api/settings/integrations/mailbox/oauth/[provider]/start/route")
      : await import("@/app/api/settings/integrations/mailbox/oauth/[provider]/callback/route");
    // Behind the proxy the request's own address is the container's.
    const res = await GET(new NextRequest(`http://localhost:3000/x?${query}`, { headers: host }), { params: Promise.resolve({ provider: "microsoft" }) });
    return new URL(res.headers.get("location")!);
  };
  const sender = async (t: string) => {
    const { resolveEmailSender } = await import("@/lib/comms/sender");
    return db.withTenant(t, (tx) => resolveEmailSender(tx, t));
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!; process.env.APP_DATABASE_URL = ""; process.env.ALLOW_SYSTEM_TX = "1";
    for (const k of ["MICROSOFT_OAUTH_CLIENT_ID", "MICROSOFT_OAUTH_CLIENT_SECRET", "OAUTH_REDIRECT_BASE"]) delete process.env[k];
    db = await import("@/db/client");
    for (const t of [firm, other]) await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Mm', 'Mm Wealth', ${"ARN-MM-" + t.slice(0, 6)})`);
  }, 60_000);
  beforeEach(() => {
    asked = [];
    session = { tenantId: firm, userId: owner, roles: ["owner"], permissions: null };
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: any, init: any) => {
      const u = new URL(String(url));
      if (u.host !== "login.microsoftonline.com") return real(url, init);
      asked.push({ path: u.pathname, form: new URLSearchParams(String(init.body)) });
      const claims = Buffer.from(JSON.stringify({ preferred_username: "info@firm.test" })).toString("base64url");
      return new Response(JSON.stringify({ access_token: "access", refresh_token: "refresh", expires_in: 3600, id_token: `x.${claims}.x` }), { status: 200 });
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    if (!db) return;
    for (const t of [firm, other]) {
      await q(sql`DELETE FROM tenant_integrations WHERE tenant_id = ${t}::uuid`);
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`);
    }
  }, 60_000);

  it("cannot start without an app, and only the owner may connect the firm's mailbox", async () => {
    expect((await go("start", "scope=tenant")).searchParams.get("oauth_error")).toBe("microsoft_oauth_not_configured");
    session = { ...session, userId: rm, roles: ["rm"] };
    expect((await go("start", "scope=tenant")).searchParams.get("oauth_error")).toBe("only_owner_can_connect_firm_mailbox");
  });

  it("signs in with the firm's own app, and mail then leaves from that address", async () => {
    await saveApp(firm, "first-secret");
    const to = await go("start", "scope=tenant");
    expect(to.origin + to.pathname).toBe("https://login.microsoftonline.com/firm.in/oauth2/v2.0/authorize");
    expect([to.searchParams.get("client_id"), to.searchParams.get("redirect_uri"), to.searchParams.get("prompt")]).toEqual([clientId, callback, "select_account"]);

    const back = await go("callback", `code=c1&state=${encodeURIComponent(to.searchParams.get("state")!)}`);
    expect(back.href).toBe("https://crm.test/dashboard/settings/email?connected=microsoft");
    expect([asked[0].path, asked[0].form.get("client_secret"), asked[0].form.get("redirect_uri")]).toEqual(["/firm.in/oauth2/v2.0/token", "first-secret", callback]);

    expect(await sender(firm)).toMatchObject({
      source: "tenant-mailbox", fromEmail: "info@firm.test", replyTo: "info@firm.test", fromName: "Mm Wealth",
      smtp: { host: "smtp.office365.com", port: 587, user: "info@firm.test", accessToken: "access" },
    });
    expect((await sender(other)).source).toBe("resend");
  });

  it("uses a renewed secret at once, and keeps sending when Teams is disconnected", async () => {
    await saveApp(firm, "second-secret");
    await sender(firm);
    expect(asked[0].form.get("client_secret")).toBe("second-secret");
    asked = [];
    const { clearTeamsConnection } = await import("@/lib/integrations/teams/connection");
    await db.withTenant(firm, (tx) => clearTeamsConnection(tx, firm));
    expect((await sender(firm)).source).toBe("tenant-mailbox");
    expect(asked[0].form.get("client_secret")).toBe("second-secret");
  });
});
