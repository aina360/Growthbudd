/**
 * PUT /api/me/pay/declaration — the caller's own tax declaration for the
 * current financial year (lib/payroll/tax.ts): the regime, the amounts they
 * declare and, from January, the proofs they submit. Saved declarations count
 * from the next payroll calculation. Self-service (session.userId only) —
 * listed in scripts/check-require-cap.mjs.
 *
 * A proof amount the employee changes goes back to "to verify"; payroll
 * verifies or rejects it (PATCH /api/payroll/declarations/:id).
 *
 * GET — the same declaration for the mobile app: exactly what the web page
 * /dashboard/my-pay/tax loads (regime, declared, proofs, submitted, the year
 * and proof deadline), plus the year's tax under both regimes for the SAVED
 * declaration, worked out by the same calculatePay call the web form makes.
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { taxDeclarations } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { employeesForMonth, fyStart, loadPayrollSettings, ytdForMonth } from "@/lib/payroll/run";
import { calculatePay, type EmployeeIn } from "@/lib/payroll/calc";
import { DeclarationSchema, PROOF_ITEMS, declarationWarnings, readDeclaration, readProofs, type ProofKey, type Proofs, type TaxRegimeKey } from "@/lib/payroll/tax";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    const today = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
    const period = `${today.slice(0, 7)}-01`;
    const fy = fyStart(period);
    const data = await withTenant(session.tenantId, async (tx) => {
      const settings = await loadPayrollSettings(tx, session.tenantId);
      const me = (await employeesForMonth(tx, session.tenantId, period, settings)).find((e) => e.userId === session.userId) ?? null;
      const ytd = (await ytdForMonth(tx, session.tenantId, period)).get(session.userId) ?? { taxableGross: 0, tds: 0 };
      const [decl] = await tx
        .select()
        .from(taxDeclarations)
        .where(and(eq(taxDeclarations.tenantId, session.tenantId), eq(taxDeclarations.userId, session.userId), eq(taxDeclarations.fyStart, fy)));
      return { settings, me, ytd, decl };
    });
    const regime: TaxRegimeKey = data.decl?.regime === "old" ? "old" : data.me?.taxRegime ?? "new";
    const declared = readDeclaration(data.decl?.declared);
    const employee: EmployeeIn | null =
      data.me?.monthlyGross != null
        ? {
            monthlyGross: data.me.monthlyGross,
            basicOverride: data.me.basicOverride,
            hraOverride: data.me.hraOverride,
            pfEnabled: data.me.pfEnabled,
            esiMode: data.me.esiMode,
            workState: data.me.workState,
            gender: data.me.gender,
            joinDate: data.me.joinDate,
            exitDate: data.me.exitDate,
          }
        : null;
    // TaxForm's projection, for what is saved.
    const mine = employee
      ? calculatePay(employee, { period, lopDays: 0, adjustments: [], ytd: data.ytd, tax: { regime, declaration: declared, proofsApplied: false } }, data.settings)
      : null;
    const fyLabel = `${fy.slice(0, 4)}-${String((Number(fy.slice(0, 4)) + 1) % 100).padStart(2, "0")}`;
    const proofDeadline = new Date(Date.UTC(Number(fy.slice(0, 4)) + 1, data.settings.proofDeadlineMonth, 0)).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
    return NextResponse.json({
      fyLabel,
      proofDeadline,
      regime,
      declared,
      proofs: readProofs(data.decl?.proofs),
      submitted: !!data.decl?.submittedAt,
      proofItems: PROOF_ITEMS,
      warnings: declarationWarnings(declared, regime),
      projection: mine
        ? {
            yearNew: regime === "new" ? mine.tax.yearTax : mine.tax.other.yearTax,
            yearOld: regime === "old" ? mine.tax.yearTax : mine.tax.other.yearTax,
            monthlyTds: mine.tds,
            alreadyDeducted: mine.tax.alreadyDeducted,
          }
        : null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const KEYS = PROOF_ITEMS.map((p) => p.key) as [ProofKey, ...ProofKey[]];
const Body = z.object({
  regime: z.enum(["new", "old"]),
  declared: DeclarationSchema,
  submit: z.boolean().optional(),
  proofs: z.record(z.enum(KEYS), z.object({ amount: z.number().min(0).max(100_000_000), note: z.string().trim().max(300).optional() })).optional(),
});

export async function PUT(req: NextRequest) {
  try {
    const session = await requireSession();
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: parse.error.issues[0]?.message ?? "Check the details" }, { status: 400 });
    const b = parse.data;
    const today = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
    const fy = fyStart(today);
    await withTenant(session.tenantId, async (tx) => {
      const [cur] = await tx
        .select()
        .from(taxDeclarations)
        .where(and(eq(taxDeclarations.tenantId, session.tenantId), eq(taxDeclarations.userId, session.userId), eq(taxDeclarations.fyStart, fy)));
      const proofs: Proofs = readProofs(cur?.proofs);
      for (const [k, v] of Object.entries(b.proofs ?? {}) as Array<[ProofKey, { amount: number; note?: string }]>) {
        const was = proofs[k];
        if (was?.status === "verified" && was.amount === v.amount) continue;
        proofs[k] = { status: "submitted", amount: v.amount, note: v.note };
      }
      const values = {
        regime: b.regime,
        declared: b.declared as Record<string, unknown>,
        proofs: proofs as Record<string, unknown>,
        submittedAt: b.submit || cur?.submittedAt ? cur?.submittedAt ?? new Date() : null,
        updatedAt: new Date(),
      };
      if (cur) await tx.update(taxDeclarations).set(values).where(eq(taxDeclarations.id, cur.id));
      else await tx.insert(taxDeclarations).values({ tenantId: session.tenantId, userId: session.userId, fyStart: fy, ...values });
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
