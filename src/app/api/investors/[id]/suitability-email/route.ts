/**
 * The suitability note typed by hand, for a client whose portfolio has no value
 * in the CRM yet (lib/comms/suitability-email).
 *
 *   GET   → { noPortfolioValue, riskCategory, provisional } — whether the send
 *           dialog should ask for the details, and the profile the email states.
 *   POST  { schemes: [{ name, type, amount, date? }], fit, reason }
 *         → sends the "Suitability Note — New Investment" email, installed for
 *           the firm on first use, through dispatch() like every outbound.
 */

import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { assertThreadAccess } from "@/lib/comms/inbox-scope";
import { investors } from "@/db/schema";
import { dispatch } from "@/lib/comms/pipeline";
import { dispatchFailureMessage } from "@/lib/comms/dispatch-messages";
import { loadClientLinkTokens, wantsClientLinkTokens } from "@/lib/comms/client-links";
import { MANUAL_SUITABILITY_TEMPLATE, SuitabilityDetails, suitabilityEmailVariables } from "@/lib/comms/suitability-email";
import { installEmailStarters } from "@/lib/templates/install-client-emails";
import { loadExposureBook } from "@/lib/investors/exposure-book";
import { assetClassExposure } from "@/lib/investors/asset-class";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";

export const dynamic = "force-dynamic";

type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];

async function loadClient(tx: Tx, tenantId: string, id: string) {
  const [inv] = await tx
    .select({ email: investors.email, provisional: investors.riskProfileProvisional })
    .from(investors)
    .where(and(eq(investors.id, id), eq(investors.tenantId, tenantId)))
    .limit(1);
  return inv ?? null;
}

/** The risk category exactly as the email will print it, or null when there is none. */
async function riskCategory(tx: Tx, tenantId: string, id: string): Promise<string | null> {
  const tokens = await loadClientLinkTokens(tx, {
    tenantId,
    subjectType: "investor",
    subjectId: id,
    want: wantsClientLinkTokens("risk.category"),
  });
  return tokens["risk.category"]?.trim() || null;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await params;
    const data = await withTenant(session.tenantId, async (tx) => {
      await assertThreadAccess(tx, session, "investor", id);
      const inv = await loadClient(tx, session.tenantId, id);
      if (!inv) return null;
      const book = await loadExposureBook(tx, session.tenantId, id);
      return {
        noPortfolioValue: assetClassExposure(book as Parameters<typeof assetClassExposure>[0]).total <= 0,
        riskCategory: await riskCategory(tx, session.tenantId, id),
        provisional: inv.provisional,
      };
    });
    if (!data) return NextResponse.json({ error: "Client not found." }, { status: 404 });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await params;
    requireCap(session.roles, "communication.send", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);

    const parsed = SuitabilityDetails.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the details." }, { status: 400 });
    }
    const variables = suitabilityEmailVariables(parsed.data);
    const clientMeta = clientMetaFromHeaders(req.headers);

    const outcome = await withTenant(session.tenantId, async (tx) => {
      await assertThreadAccess(tx, session, "investor", id);
      const inv = await loadClient(tx, session.tenantId, id);
      if (!inv) return { error: "Client not found.", status: 404 } as const;
      if (!inv.email) return { error: "This client has no email address on file.", status: 400 } as const;
      if (!(await riskCategory(tx, session.tenantId, id))) {
        return { error: "This client has no risk profile on record. Capture one first — the note states it.", status: 422 } as const;
      }

      await installEmailStarters(tx, session.tenantId, [MANUAL_SUITABILITY_TEMPLATE], session.userId);

      // Stable for ten minutes, so a double click or a retry after a slow
      // response is the same send; changed details are a new one.
      const digest = createHash("sha256").update(JSON.stringify(variables)).digest("hex").slice(0, 16);
      const sent = await dispatch(tx, {
        tenantId: session.tenantId,
        channel: "email",
        templateKey: MANUAL_SUITABILITY_TEMPLATE,
        recipient: inv.email,
        variables,
        category: "utility",
        investorId: id,
        actorUserId: session.userId,
        idempotencyKey: `suitability-email:${id}:${digest}:${Math.floor(Date.now() / 600_000)}`,
      });

      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "communication.send",
        entityType: "communication",
        entityId: sent.communicationId || "—",
        after: { channel: "email", recipient: inv.email, template: MANUAL_SUITABILITY_TEMPLATE, details: parsed.data, status: sent.status },
        ...clientMeta,
      });
      return { sent } as const;
    });

    if ("error" in outcome) return NextResponse.json({ error: outcome.error }, { status: outcome.status });
    const { sent } = outcome;
    if (sent.status === "skipped" || sent.status === "failed") {
      return NextResponse.json({ ...sent, error: dispatchFailureMessage(sent) }, { status: 422 });
    }
    return NextResponse.json({ ok: true, status: sent.status });
  } catch (err) {
    return handleApiError(err);
  }
}
