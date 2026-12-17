/**
 * POST — "Connect incoming messages": create the firm's Vartify webhook for
 * message.received / message.sent / message.status pointing at this CRM
 * (lib/comms/vartify-chat registerWebhook) and save the secret Vartify returns,
 * so nobody copies a link or a secret by hand. Owner only, like the rest of
 * the Vartify settings.
 */

import { NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { getTenantIntegration, upsertTenantIntegration } from "@/lib/comms/integrations";
import { appBaseUrl } from "@/lib/share-tokens/sample";
import { eq } from "drizzle-orm";
import { tenants } from "@/db/schema";
import { isOwnWebhookUrl, registerWebhook, vartifyConfigFor, VartifyError } from "@/lib/comms/vartify-chat";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const session = await requireSession();
    if (!session.roles?.includes("owner")) {
      return NextResponse.json({ error: "Only the firm owner can change the Vartify connection." }, { status: 403 });
    }
    const { cfg, customDomain } = await withTenant(session.tenantId, async (tx) => ({
      cfg: await vartifyConfigFor(tx, session.tenantId),
      customDomain: (await tx.select({ d: tenants.customDomain }).from(tenants).where(eq(tenants.id, session.tenantId)).limit(1))[0]?.d ?? null,
    }));
    if (!cfg) return NextResponse.json({ error: "Connect Vartify first." }, { status: 409 });

    const url = `${appBaseUrl()}/api/webhooks/vartify?firm=${session.tenantId}`;
    // Our addresses: the app's own host, every *.ainatech.in host (subdomains,
    // the older ainacrm link), and the firm's own domain.
    const appHost = new URL(appBaseUrl()).hostname;
    const ourHosts = [appHost, ".ainatech.in", "ainatech.in", ...(customDomain ? [customDomain] : [])];
    let hook: Awaited<ReturnType<typeof registerWebhook>>;
    try {
      hook = await registerWebhook(cfg, url, (u) => u === url || isOwnWebhookUrl(u, session.tenantId, ourHosts));
    } catch (e) {
      if (e instanceof VartifyError) return NextResponse.json({ error: e.message }, { status: e.status === 403 ? 400 : 502 });
      throw e;
    }

    await withTenant(session.tenantId, async (tx) => {
      const row = await getTenantIntegration(tx, session.tenantId, "vartify");
      if (!row) return;
      await upsertTenantIntegration(tx, session.tenantId, "vartify",
        { ...row.config, webhookSecret: hook.secret, webhookId: hook.id }, row.senderConfig);
    });
    return NextResponse.json({ ok: true, webhookSecretSet: true, removed: hook.removed, others: hook.others });
  } catch (err) {
    return handleApiError(err);
  }
}
