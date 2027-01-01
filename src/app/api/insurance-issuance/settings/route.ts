/**
 * /api/insurance-issuance/settings — how the client's form and the insurer's
 * request go out, and the firm's changes to the forms (flag "insuranceIssuance").
 *   GET  anyone who sees insurance
 *   PUT  { autoForm, autoRemind, autoInsurer, linkDays } or { form: { key, change } } — owner only
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { EXTRA_TYPES, FORMS } from "@/lib/insurance/issuance/forms";
import { issuanceEnabled, loadIssuanceSettings, saveIssuanceSettings, scopeOf } from "@/lib/insurance/issuance/service";

export const dynamic = "force-dynamic";

const key = z.string().max(60);
const Change = z.object({
  hidden: z.array(key).max(200).optional(), required: z.record(key, z.boolean()).optional(), labels: z.record(key, z.string().max(300)).optional(),
  extra: z.array(z.object({ section: z.number().int().min(0).max(40), field: z.object({ k: key, label: z.string().max(300), type: z.enum(EXTRA_TYPES), req: z.boolean().optional(), options: z.array(z.string().max(100)).max(30).optional() }) })).max(30).optional(),
});
const Body = z.union([
  z.object({ form: z.object({ key: key.refine((k) => !!FORMS[k]), change: Change }) }),
  z.object({ autoForm: z.boolean(), autoRemind: z.boolean().optional(), autoInsurer: z.boolean(), linkDays: z.number().int().min(3).max(90) }),
]);
const NOT_FOUND = () => NextResponse.json({ error: "Not found" }, { status: 404 });

export async function GET() {
  try {
    const s = await requireSession();
    if (!(await issuanceEnabled(s))) return NOT_FOUND();
    requireCap(s.roles, "insurance.view", s.permissions);
    return NextResponse.json({ settings: await withTenant(s.tenantId, (tx) => loadIssuanceSettings(tx, s.tenantId), scopeOf(s)) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const s = await requireSession();
    if (!(await issuanceEnabled(s))) return NOT_FOUND();
    requireCap(s.roles, "insurance.write", s.permissions);
    if (!s.roles.includes("owner")) return NextResponse.json({ error: "Only the owner can change this." }, { status: 403 });
    await assertActiveLicense(s.tenantId, s.roles);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Check what you entered." }, { status: 400 });
    return NextResponse.json({ settings: await withTenant(s.tenantId, async (tx) => { await saveIssuanceSettings(tx, s, parsed.data); return loadIssuanceSettings(tx, s.tenantId); }, scopeOf(s)) });
  } catch (err) {
    return handleApiError(err);
  }
}
