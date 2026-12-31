/**
 * /api/insurance-claims/process-settings — the firm's reply times, who checks a
 * claim file, and what each insurer needs (flag "insuranceClaimProcess").
 *   GET     everything, for anyone who sees claims
 *   PUT     { times, needCheck, checkers } — owner only
 *   POST    one insurer, new or changed — anyone who works claims
 *   DELETE  ?id= one insurer
 */

import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { idOr404, openSettings } from "@/lib/insurance/claim-process/api";
import { DEFAULT_TIMES } from "@/lib/insurance/claim-process/core";
import { loadSettings, removeInsurer, saveInsurer, saveSettings } from "@/lib/insurance/claim-process/service";

export const dynamic = "force-dynamic";
const times = z.record(z.string().max(40), z.union([z.string().max(10), z.number(), z.null()])).default({});
const Settings = z.object({ times, needCheck: z.boolean(), checkers: z.array(z.string().uuid()).max(100) });
const Insurer = z.object({ id: z.string().uuid().optional(), insurer: z.string().trim().min(1).max(200), claimEmail: z.string().max(500).default(""), phone: z.string().max(60).default(""), times });

export async function GET() {
  try {
    const { session, scope, canWrite, isOwner } = await openSettings();
    const out = await withTenant(session.tenantId, async (tx) => ({
      ...(await loadSettings(tx, session.tenantId)),
      people: (await tx.execute(sql`SELECT id, name FROM users WHERE tenant_id = ${session.tenantId}::uuid AND status = 'active' AND deleted_at IS NULL AND NOT ('owner' = ANY(roles::text[])) ORDER BY name`)).rows,
    }), scope);
    return NextResponse.json({ ...out, defaults: DEFAULT_TIMES, canWrite, isOwner });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const { session, scope, isOwner } = await openSettings(true);
    requireCap(session.roles, "insurance.claims.write", session.permissions);
    if (!isOwner) return NextResponse.json({ error: "Only the owner can change this." }, { status: 403 });
    const parsed = Settings.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Check the times." }, { status: 400 });
    return NextResponse.json(await withTenant(session.tenantId, async (tx) => { await saveSettings(tx, session, parsed.data); return loadSettings(tx, session.tenantId); }, scope));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { session, scope } = await openSettings(true);
    requireCap(session.roles, "insurance.claims.write", session.permissions);
    const parsed = Insurer.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Choose the insurer." }, { status: 400 });
    return NextResponse.json(await withTenant(session.tenantId, async (tx) => { const id = await saveInsurer(tx, session, parsed.data); return { id, ...(await loadSettings(tx, session.tenantId)) }; }, scope));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { session, scope } = await openSettings(true);
    requireCap(session.roles, "insurance.claims.write", session.permissions);
    await removeInsurer(session, idOr404(req.nextUrl.searchParams.get("id") ?? ""));
    return NextResponse.json(await withTenant(session.tenantId, (tx) => loadSettings(tx, session.tenantId), scope));
  } catch (err) {
    return handleApiError(err);
  }
}
