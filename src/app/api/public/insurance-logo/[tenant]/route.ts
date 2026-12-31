/** GET /api/public/insurance-logo/[tenant] — the logo on a firm's insurance mails, for the mail app that opens one. */

import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";

export const dynamic = "force-dynamic";

const none = () => new NextResponse(null, { status: 404 });

export async function GET(_req: NextRequest, { params }: { params: Promise<{ tenant: string }> }) {
  try {
    const { tenant } = await params;
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(tenant)) return none();
    const [r] = await withTenant(tenant, async (tx) => (await tx.execute(sql`
      SELECT letterhead->>'logo' AS logo FROM insurance_issuance_settings WHERE tenant_id = ${tenant}::uuid`)).rows as Array<{ logo: string | null }>);
    const m = /^data:(image\/(?:png|jpeg|jpg));base64,([A-Za-z0-9+/=]+)$/.exec(r?.logo ?? "");
    if (!m) return none();
    return new NextResponse(new Uint8Array(Buffer.from(m[2], "base64")), {
      headers: { "content-type": m[1], "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff" },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
