/**
 * GET → { enabled } — is the firm's WhatsApp (Vartify) connected and may this
 * person send? The WhatsApp icons beside a client or lead open the CRM chat
 * when it is, and the person's own WhatsApp otherwise.
 */

import { NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { chatEnabled } from "@/lib/comms/whatsapp-chat";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    if (!can(session.roles, "communication.send", session.permissions)) return NextResponse.json({ enabled: false });
    const enabled = await withTenant(session.tenantId, (tx) => chatEnabled(tx, session.tenantId));
    return NextResponse.json({ enabled }, { headers: { "Cache-Control": "private, max-age=300" } });
  } catch (err) {
    return handleApiError(err);
  }
}
