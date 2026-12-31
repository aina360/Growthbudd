/** POST { status, reason? } — an insurance lead's own status (flag insuranceLeads, lib/insurance/leads). */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { clientMetaFromHeaders } from "@/lib/audit";
import { assertActiveLicense } from "@/lib/auth/license";
import { requireAny } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { PICKABLE_STATUSES, type LeadStatusKey } from "@/lib/insurance/leads/core";
import { hasInsuranceLeads, setInsuranceLeadStatus } from "@/lib/insurance/leads/service";
import { loadEditableLead } from "@/lib/leads/access";

export const dynamic = "force-dynamic";

const Body = z.object({
  status: z.enum(PICKABLE_STATUSES.map((s) => s.key) as [LeadStatusKey, ...LeadStatusKey[]]),
  reason: z.string().max(300).nullable().optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireAny(session.roles, ["lead.edit.all", "lead.edit.assigned"], session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    if (!(await hasInsuranceLeads(session))) return NextResponse.json({ error: "Not available for this firm." }, { status: 404 });
    const body = Body.safeParse(await req.json().catch(() => ({})));
    if (!body.success) return NextResponse.json({ error: "Choose a status." }, { status: 400 });
    const lead = await withTenant(session.tenantId, async (tx) =>
      setInsuranceLeadStatus(tx, session, await loadEditableLead(tx, session, id), { status: body.data.status, reason: body.data.reason ?? null }, clientMetaFromHeaders(req.headers)));
    return NextResponse.json({ ok: true, stage: lead.stage });
  } catch (err) {
    return handleApiError(err);
  }
}
