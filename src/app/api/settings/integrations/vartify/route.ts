/**
 * Vartify WhatsApp integration — per-tenant credential setup (one-time).
 *
 * The MFD saves their Vartify webhook (api) key ONCE here; after that every
 * WhatsApp send just references a template name and the pipeline uses these
 * stored, encrypted credentials. Only an owner can manage firm-level keys.
 *
 *   GET    → connection status (masked key, never the secret)
 *   POST   → save / update { apiKey, webhookUrl?, defaultLanguage? }, then create
 *            the required WhatsApp templates and submit them to Meta
 *   DELETE → disconnect (soft-disable)
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import {
  getTenantIntegrationStatus,
  upsertTenantIntegration,
  disableTenantIntegration,
} from "@/lib/comms/integrations";
import { handleApiError } from "@/lib/api/error-handler";
import { getTenantIntegration } from "@/lib/comms/integrations";
import { appBaseUrl } from "@/lib/share-tokens/sample";
import type { Tx } from "@/db/client";
import { provisionWhatsappTemplates } from "@/lib/templates/whatsapp-provision";

/** The firm's own webhook link + whether its Vartify secret is saved. */
async function inboundStatus(tx: Tx, tenantId: string) {
  const row = await getTenantIntegration(tx, tenantId, "vartify");
  return {
    inboundUrl: `${appBaseUrl()}/api/webhooks/vartify?firm=${tenantId}`,
    webhookSecretSet: !!(typeof row?.config.webhookSecret === "string" && row.config.webhookSecret.trim()),
  };
}

export const dynamic = "force-dynamic";

function requireOwner(roles: string[] | undefined) {
  if (!roles?.includes("owner")) {
    return NextResponse.json(
      { error: "forbidden: only the firm owner can manage integration keys" },
      { status: 403 }
    );
  }
  return null;
}

export async function GET() {
  try {
    const session = await requireSession();
    const status = await withTenant(session.tenantId, async (tx) => ({
      ...(await getTenantIntegrationStatus(tx, session.tenantId, "vartify")),
      ...(await inboundStatus(tx, session.tenantId)),
    }));
    return NextResponse.json(status);
  } catch (err) {
    return handleApiError(err);
  }
}

const SaveSchema = z.object({
  apiKey: z.string().trim().min(1, "API key is required").max(500),
  webhookUrl: z.string().trim().url().max(500).optional().or(z.literal("")),
  defaultLanguage: z.string().trim().max(20).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    const forbidden = requireOwner(session.roles);
    if (forbidden) return forbidden;

    const parsed = SaveSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "invalid input", details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const { apiKey, webhookUrl, defaultLanguage } = parsed.data;

    const config: Record<string, any> = { apiKey };
    if (webhookUrl) config.webhookUrl = webhookUrl;
    if (defaultLanguage) config.defaultLanguage = defaultLanguage;

    await withTenant(session.tenantId, async (tx) => {
      // A new token keeps the webhook secret already saved (it is set separately).
      const before = await getTenantIntegration(tx, session.tenantId, "vartify");
      if (before?.config.webhookSecret) config.webhookSecret = before.config.webhookSecret;
      await upsertTenantIntegration(tx, session.tenantId, "vartify", config);
    });

    // Connecting is the moment the firm needs its templates: create the required
    // utility + marketing set and send every one to Meta for approval. It runs
    // after the response (about twenty calls to Vartify) — progress shows in
    // Settings → Integrations and the Templates screen, and anything that fails
    // is retried by the sync worker.
    void provisionWhatsappTemplates({ tenantId: session.tenantId, userId: session.userId }).catch((err) =>
      console.error("[vartify] template provisioning failed:", err)
    );

    const status = await withTenant(session.tenantId, async (tx) => ({
      ...(await getTenantIntegrationStatus(tx, session.tenantId, "vartify")),
      ...(await inboundStatus(tx, session.tenantId)),
    }));
    return NextResponse.json({ ok: true, ...status, templatesStarted: true });
  } catch (err) {
    return handleApiError(err);
  }
}

const SecretSchema = z.object({ webhookSecret: z.string().trim().max(300) });

/** PATCH { webhookSecret } — the secret Vartify showed when the firm added our
 *  webhook link (Vartify → Settings → Webhooks). "" clears it. */
export async function PATCH(req: NextRequest) {
  try {
    const session = await requireSession();
    const forbidden = requireOwner(session.roles);
    if (forbidden) return forbidden;
    const parsed = SecretSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "invalid input" }, { status: 400 });
    const out = await withTenant(session.tenantId, async (tx) => {
      const row = await getTenantIntegration(tx, session.tenantId, "vartify");
      if (!row) return null;
      const config = { ...row.config };
      if (parsed.data.webhookSecret) config.webhookSecret = parsed.data.webhookSecret;
      else delete config.webhookSecret;
      await upsertTenantIntegration(tx, session.tenantId, "vartify", config, row.senderConfig);
      return {
        ...(await getTenantIntegrationStatus(tx, session.tenantId, "vartify")),
        ...(await inboundStatus(tx, session.tenantId)),
      };
    });
    if (!out) return NextResponse.json({ error: "Connect Vartify first." }, { status: 409 });
    return NextResponse.json(out);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE() {
  try {
    const session = await requireSession();
    const forbidden = requireOwner(session.roles);
    if (forbidden) return forbidden;

    await withTenant(session.tenantId, async (tx) => {
      await disableTenantIntegration(tx, session.tenantId, "vartify");
    });
    return NextResponse.json({ ok: true, connected: false });
  } catch (err) {
    return handleApiError(err);
  }
}
