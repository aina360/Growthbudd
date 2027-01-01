import { handleApiError } from "@/lib/api/error-handler";
/**
 * Single insurance claim.
 *   GET    /api/insurance-claims/[id]
 *   PATCH  /api/insurance-claims/[id]
 *   DELETE /api/insurance-claims/[id]
 */
import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { mergeClaimDetails } from "@/lib/insurance/extra-fields";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { claimForViewer, seesClaimPapers } from "@/lib/insurance/privacy";
import { require as requireCap } from "@/lib/auth/rbac";
import { ringClaim } from "@/lib/insurance/claim-process/bell";
import { claimProcessEnabled } from "@/lib/insurance/claim-process/service";
import { insuranceClientScopeSql, loadViewableClaim } from "@/lib/insurance/register-access";
import { loadViewableInvestor } from "@/lib/investors/access";
import { assertActiveLicense } from "@/lib/auth/license";
import { binOn, putInBin } from "@/lib/insurance/bin";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { insuranceClaims, insurancePolicies, investors, CLAIM_STATUSES, CLAIM_TYPES, CLAIM_MODES, INTIMATION_MODES, SUBMITTED_MODES } from "@/db/schema";
import { policyStatusForClaim } from "@/lib/insurance/claim-status";
import { claimFileKey, mergeDocuments, uploadsOf } from "@/lib/insurance/claim-process/files";
import { deleteObject } from "@/lib/storage/s3";

export const dynamic = "force-dynamic";

const ClaimDoc = z.object({
  name: z.string().max(200),
  docType: z.string().max(60).optional(),
  key: z.string().max(400).optional(),
  url: z.string().max(800).optional(),
  mime: z.string().max(120).optional(),
  size: z.number().optional(),
  uploadedAt: z.string().optional(),
  /** An uploaded file: listed by its own route, so one sent here is left alone. */
  fileId: z.string().max(60).optional(),
});

const Patch = z
  .object({
    policyId: z.string().uuid().nullable().optional(),
    policyNumber: z.string().max(80).nullable().optional(),
    insurer: z.string().max(160).nullable().optional(),
    investorId: z.string().uuid().nullable().optional(),
    proposerName: z.string().min(1).max(160).optional(),
    contactPerson: z.string().max(160).nullable().optional(),
    email: z.string().email().nullable().optional().or(z.literal("")),
    phone: z.string().max(20).nullable().optional(),
    claimStatus: z.enum(CLAIM_STATUSES).optional(),
    policyDetails: z.string().max(2000).nullable().optional(),
    claimType: z.enum(CLAIM_TYPES).nullable().optional(),
    claimMode: z.enum(CLAIM_MODES).nullable().optional(),
    intimationMode: z.enum(INTIMATION_MODES).nullable().optional(),
    submittedMode: z.enum(SUBMITTED_MODES).nullable().optional(),
    admissionDate: z.string().nullable().optional(),
    intimationDate: z.string().nullable().optional(),
    submissionDate: z.string().nullable().optional(),
    settlementDate: z.string().nullable().optional(),
    claimedAmount: z.number().min(0).optional(),
    settledAmount: z.number().min(0).optional(),
    rmId: z.string().uuid().nullable().optional(),
    comments: z.string().max(2000).nullable().optional(),
    documents: z.array(ClaimDoc).max(50).optional(),
    /** The firm's extra claim fields (insuranceExtraFields) — lib/insurance/extra-fields.ts. */
    details: z.record(z.any()).optional(),
  })
  .strict();

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.claims.view", session.permissions);
    const row = await withTenant(session.tenantId, async (tx) => {
      // Only a claim whose client is in the viewer's scope (404 otherwise).
      const c = await loadViewableClaim(tx, session, id);
      if (!c) return null;
      const inv = c.investorId
        ? (await tx.select({ name: investors.name }).from(investors).where(eq(investors.id, c.investorId)).limit(1))[0]
        : null;
      return { ...c, investorName: inv?.name ?? null };
    });
    if (!row) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json(claimForViewer(session, row));
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.claims.write", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const parse = Patch.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body", issues: parse.error.issues }, { status: 400 });
    // The papers of a claim are changed only by someone who can see them.
    if (parse.data.documents && !seesClaimPapers(session)) {
      return NextResponse.json({ error: "Your access does not include claim papers." }, { status: 403 });
    }
    const clientMeta = clientMetaFromHeaders(req.headers);

    const result = await withTenant(session.tenantId, async (tx) => {
      const before = await loadViewableClaim(tx, session, id);
      if (!before) return null;
      // A claim being set to settled carries its amount and date — what this
      // request sends, else what the claim already holds.
      const d = parse.data;
      if (d.claimStatus === "settled_fully" || d.claimStatus === "settled_partially") {
        const amount = Number(d.settledAmount ?? before.settledAmount);
        const date = d.settlementDate !== undefined ? d.settlementDate : before.settlementDate;
        if (!(amount > 0) || !date) {
          throw Object.assign(new Error("A settled claim needs the settled amount and the settlement date."), { status: 400 });
        }
      }
      // Re-linking: the new client / policy must be in the caller's scope too.
      if (parse.data.investorId && !(await loadViewableInvestor(tx, session, parse.data.investorId))) {
        throw Object.assign(new Error("Client not found"), { status: 404 });
      }
      if (parse.data.policyId) {
        const [pol] = await tx.select({ id: insurancePolicies.id }).from(insurancePolicies)
          .where(and(eq(insurancePolicies.id, parse.data.policyId), await insuranceClientScopeSql(tx, session, sql`${insurancePolicies.investorId}`, sql`${insurancePolicies.policyType}`)))
          .limit(1);
        if (!pol) throw Object.assign(new Error("Policy not found"), { status: 404 });
      }
      const patch: any = { ...parse.data, updatedAt: new Date() };
      // The form owns the extra fields it shows; any other key (the Zoho id) stays.
      if (d.details) patch.details = mergeClaimDetails(before.details, d.details);
      if (d.documents) patch.documents = mergeDocuments(before.documents, d.documents);
      for (const k of ["claimedAmount", "settledAmount"] as const) {
        if (patch[k] != null) patch[k] = String(patch[k]);
      }
      const r = await tx.update(insuranceClaims).set(patch).where(and(eq(insuranceClaims.id, id), eq(insuranceClaims.tenantId, session.tenantId))).returning();

      // #5 Reconcile the linked policy's status with the claim's. Only move a
      // live/claim policy (never clobber matured/lapsed/surrendered/cancelled).
      if (before.policyId && parse.data.claimStatus && parse.data.claimStatus !== before.claimStatus) {
        const next = policyStatusForClaim(parse.data.claimStatus);
        if (next) {
          await tx.update(insurancePolicies)
            .set({ status: next, updatedAt: new Date() } as any)
            .where(and(
              eq(insurancePolicies.id, before.policyId),
              eq(insurancePolicies.tenantId, session.tenantId),
              inArray(insurancePolicies.status, ["active", "claim_filed", "claim_settled"]),
            ));
        }
      }

      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "insurance_claim.update",
        entityType: "insurance_claim",
        entityId: id,
        before: { claimStatus: before.claimStatus, settledAmount: before.settledAmount } as any,
        after: parse.data as any,
        ...clientMeta,
      });
      if (/^settled/.test(d.claimStatus ?? "") && !/^settled/.test(before.claimStatus) && (await claimProcessEnabled(session))) await ringClaim(tx, session.tenantId, session.userId, id, "settled");
      return r[0];
    });
    if (!result) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json(claimForViewer(session, result));
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.claims.write", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const clientMeta = clientMetaFromHeaders(req.headers);
    const bin = await binOn(session);
    const files = await withTenant(session.tenantId, async (tx) => {
      const before = await loadViewableClaim(tx, session, id);
      if (!before) return null;
      if (bin) await putInBin(tx, session, "claim", id, before.proposerName || "Claim", [before.policyNumber, before.insurer].filter(Boolean).join(" · "));
      await tx.delete(insuranceClaims).where(and(eq(insuranceClaims.id, id), eq(insuranceClaims.tenantId, session.tenantId)));
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "insurance_claim.delete",
        entityType: "insurance_claim",
        entityId: id,
        before: { proposerName: before.proposerName, claimStatus: before.claimStatus },
        ...clientMeta,
      });
      // In Trash the claim keeps its files, so that it comes back whole.
      return bin ? [] : uploadsOf(before.documents);
    });
    if (!files) return NextResponse.json({ error: "not found" }, { status: 404 });
    // After the commit: a storage hiccup must not bring the claim back.
    for (const f of files) await deleteObject(claimFileKey(session.tenantId, id, f.fileId)).catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return handleApiError(err);
  }
}
