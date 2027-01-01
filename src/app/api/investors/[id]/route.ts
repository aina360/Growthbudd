import { clientCells } from "@/lib/sheet/cells";
import { clashBody, findSheetClash, type SheetClash } from "@/lib/sheet/conflict-server";
import { assertInvestorAccess, investorScopeCondition, isInsuranceTeamClient, seesInsuranceClients } from "@/lib/investors/access";
import { handleApiError } from "@/lib/api/error-handler";
/**
 * Single investor endpoints.
 *
 *   GET    /api/investors/[id]   — full investor + folios + sips + last comms
 *   PATCH  /api/investors/[id]   — partial update (catalog-writable fields only)
 *   DELETE /api/investors/[id]   — PERMANENT hard delete: removes the client and
 *                                  cascades its owned-data subgraph (folios,
 *                                  transactions, SIPs, goals, proposals … per
 *                                  migration 0131). Irreversible. Gated on the
 *                                  narrow `investor.delete` capability (owner /
 *                                  compliance only) — NOT `investor.edit.all`.
 */

import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { withIdempotentMutation } from "@/lib/api/idempotent-mutation";
import { resolveCategory } from "@/lib/investors/client-categories-server";
import { categoryIsAuto } from "@/lib/investors/category-rules-server";
import { requireSession } from "@/lib/auth/session";
import { maskAmounts } from "@/lib/investors/amounts";
import { require as requireCap, requireAny, can } from "@/lib/auth/rbac";
import { cleanUccCodes } from "@/lib/investors/ucc";
import { mergeAddress } from "@/lib/investors/form-changes";
import { isMinorKey, ownPan } from "@/lib/investors/pan-display";
import { isGrownUp, isGuardiansPan } from "@/lib/investors/minor-pan";
import { CLIENT_TYPE_KEYS, TypeDetailsSchema, canNominate, cleanTypeDetails, overStoredDetails, singleHoldingOnly } from "@/lib/investors/client-types";
import { applyFamilySharedDetails, familyHeadedBy, familySharedDetails } from "@/lib/families/shared-details";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { healthFields } from "@/lib/investors/health";
import { computeNextReview, differsFromFamilyCadence, type ReviewFrequency } from "@/lib/investors/review-cadence";
import { NomineesArray } from "@/lib/investors/nominee";
import { ReferralsArray } from "@/lib/investors/referral";
import { moveReferrerOnSourceLeads, referredByEdit, syncReferralLinks } from "@/lib/investors/referred-by";
import { ReferredByDetailsShape, referralDetailsEnabled, referredByDetailsPatch } from "@/lib/investors/referral-details";
import { registerNomineePanDocs } from "@/lib/investors/nominee-docs";
import { loadTenantLicense } from "@/lib/auth/license";
import { NOMINEE_IDENTITY_FLAG } from "@/lib/investors/nominee-identity";
import { recomputeFamilyHealthForInvestor } from "@/lib/families/health-persist";
import { autoAdvance, resolveLeadIdForInvestor } from "@/lib/blueprints/auto-advance";
import { getClientHealth } from "@/lib/metrics/health";
import { setFamilyRmFromClient } from "@/lib/families/head-rm";
import { applyDemise, applyInactive, clearDemise, demiseDateError, type DemiseEffects } from "@/lib/investors/demise";
import { clientsHoldingMoney, holdersMessage } from "@/lib/investors/holds-money";
import {
  investors,
  folios,
  sips,
  goals,
  communications,
  serviceRequests,
  tasks,
  eventsOutbox,
  auditLog,
  complianceDocuments,
  users,
  // Tables that reference the client by a plain uuid (NO foreign key), so the
  // migration-0131 FK cascade never reaches them — cleaned up explicitly on purge.
  reviewMeetings,
  sipRejections,
  onboardingPipelines,
  riskProfileResponses,
  activities,
  shareTokens,
  financialDiscoveries,
  leads,
  families,
} from "@/db/schema";

export const dynamic = "force-dynamic";

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const PAN_TAKEN = "Another client already has this PAN. If they are the same person, use Merge Clients instead.";

/** Client-phase stages BEFORE "UCC Activated" — see the KYC route's identical
 *  PRE_KYC_STAGES for why this guard exists (forward-only advance). */
const PRE_UCC_STAGES = new Set([
  "kyc_validated", "kyc_registered", "kyc_pending", "modify_kyc", "physical_kyc", "online_kyc",
  "ucc_create",
]);
/** Client-phase stages BEFORE "Mandate Activated". */
const PRE_MANDATE_STAGES = new Set([
  "kyc_validated", "kyc_registered", "kyc_pending", "modify_kyc", "physical_kyc", "online_kyc",
  "ucc_create", "ucc_activated", "mandate_create",
]);

// A PATCH writes only the fields it carries, over the record as it is now. A form
// sends what was changed on it (lib/investors/form-changes.ts), so a record that
// moved on while it was open is never refused and keeps its newer values.
const AddressShape = z.object({
  line1: z.string().max(300).optional(),
  city: z.string().max(120).optional(),
  state: z.string().max(120).optional(),
  pincode: z.string().max(12).optional(),
  country: z.string().max(80).optional(),
});

const Patch = z.object({
  name: z.string().optional(),
  // Master identity — editable so RMs can fix typos. PAN is checked and
  // uppercased in the handler; an empty value leaves it unchanged. (DOB is below.)
  pan: z.string().max(20).nullable().optional(),
  email: z.string().email().optional().or(z.literal("")),
  // Nullable: the edit modal sends `null` to CLEAR a phone (it builds
  // `f.phone || null`), and a client with no number on file round-trips the
  // same way. Declared non-nullable these rejected the whole payload with a
  // bare "invalid body" — the save failed with nothing pointing at the field.
  phone: z.string().nullable().optional(),
  whatsappPhone: z.string().nullable().optional(),
  // Client photo — storage key (general kind) or external URL; "" clears it.
  avatarUrl: z.string().max(500).nullable().optional(),
  segmentTag: z.enum(["HNI", "Affluent", "Retail", "NRI", "Corporate"]).optional(),
  investorCategory: z.enum(CLIENT_TYPE_KEYS).optional(),
  /** What the client type adds (guardian, Karta, entity, NRI…) — lib/investors/client-types.ts. */
  typeDetails: TypeDetailsSchema.nullish(),
  /** A minor's guardian, when the guardian is a client too. Their risk
   *  profile becomes the minor's (migration 0234). */
  guardianInvestorId: z.string().uuid().nullable().optional(),
  /** Who referred this client: another client, or a name alone (lib/investors/referred-by.ts). */
  referredByInvestorId: z.string().uuid().nullable().optional(),
  referralClientName: z.string().max(200).nullable().optional(),
  /** Relationship / PAN / mobile of the referrer — only for a firm with the switch (lib/investors/referral-details.ts). */
  ...ReferredByDetailsShape,
  rmId: z.string().uuid().optional(),
  // Client-service preferences
  statementCadence: z.enum(["off", "monthly", "quarterly"]).optional(),
  languagePref: z.enum(["en", "hi", "gu", "mr", "ta", "te", "kn", "bn", "ml", "pa"]).optional(),
  riskProfile: z.enum(["conservative", "moderate", "aggressive", "very_aggressive"]).optional(),
  nomineeName: z.string().optional(),
  nomineeRelation: z.string().optional(),
  bankName: z.string().optional(),
  bankAccountNumberMasked: z.string().optional(),
  bankIfsc: z.string().optional(),
  // Multiple nominees / bank accounts. The legacy single columns above are kept
  // in sync with the first array entry (mirrored in the handler).
  nominees: NomineesArray,
  referrals: ReferralsArray,
  bankAccounts: z.array(z.object({
    bankName: z.string().max(120),
    accountMasked: z.string().max(60).optional(),
    ifsc: z.string().max(20).optional(),
    accountType: z.string().max(20).optional(),
  })).max(10).optional(),
  notes: z.string().optional(),
  // KYC tracker (Network FP 2.4 parity, migration 0024)
  nameAsPerPan: z.string().max(200).nullable().optional(),
  kycStatus: z
    .enum([
      "pending",
      "registered",
      "verified",
      "validated",
      "hold",
      "rejected",
      "expired",
      "re_kyc_required",
    ])
    .optional(),
  panAadhaarLinkStatus: z
    .enum(["linked", "not_linked", "pending", "not_applicable"])
    .nullable()
    .optional(),
  residencyStatus: z
    .enum(["indian_resident", "nri", "oci", "pio", "foreign_national"])
    .nullable()
    .optional(),
  aadhaarLast4: z
    .string()
    .regex(/^\d{4}$/, "Aadhaar last 4 must be 4 digits")
    .nullable()
    .optional()
    .or(z.literal("")),
  kycValidatedAt: z.string().nullable().optional(),
  ckycNumber: z.string().max(40).nullable().optional(),
  ckycExpiryAt: z.string().nullable().optional(),
  /** Cross-sell / product-holdings matrix: { productKey: statusKey }. */
  crossSell: z.record(z.string(), z.string()).nullable().optional(),
  // ── Master-record editable fields (Sanchay parity) ──────────────────
  dob: z.string().nullable().optional(), // YYYY-MM-DD (date column accepts string)
  gender: z.enum(["M", "F", "O"]).nullable().optional(),
  alternatePhone: z.string().max(20).nullable().optional(),
  occupation: z.string().max(120).nullable().optional(),
  incomeRange: z.string().max(60).nullable().optional(),
  employerName: z.string().max(200).nullable().optional(),
  address: AddressShape.nullable().optional(),
  /** The address as the form showed it: then only the parts edited there are written. */
  addressAsOpened: AddressShape.optional(),
  serviceTier: z.enum(["A", "B", "C"]).nullable().optional(),
  // A code from the firm's Client Categories master (checked in the handler, against its list).
  clientCategory: z.string().trim().min(1).max(6).nullable().optional(),
  bseUccCode: z.string().max(40).nullable().optional(),
  nseCanCode: z.string().max(40).nullable().optional(),
  uccCodes: z.array(z.string()).nullable().optional(),
  mandateStatus: z.enum(["none", "pending", "active", "expired", "rejected", "cancelled"]).nullable().optional(),
  mandateRefNo: z.string().max(60).nullable().optional(),
  status: z.enum(["active", "dormant", "inactive", "redemption_risk", "closed", "exited"]).optional(),
  reviewFrequency: z.enum(["monthly", "quarterly", "half_yearly", "annual"]).nullable().optional(),
  // Explicit review dates. The cadence preset auto-derives nextReviewAt, but an
  // RM must be able to record when a review ACTUALLY happened (and override the
  // next one) — a real review rarely lands exactly on the computed date.
  // An explicit value always wins over the auto-computation below.
  lastReviewAt: z.string().nullable().optional(),
  nextReviewAt: z.string().nullable().optional(),
  // Custom review cadence in days (overrides the preset above). 1–3650 days.
  reviewFrequencyDays: z.number().int().min(1).max(3650).nullable().optional(),
  // Relationship dates — onboardedAt is a timestamp (coerced to Date in the
  // handler); anniversaryDate is a plain date column (accepts YYYY-MM-DD).
  onboardedAt: z.string().nullable().optional(),
  anniversaryDate: z.string().nullable().optional(),
  // Date of demise (any client type). Recording one stops the client's SIPs and
  // pending orders — lib/investors/demise.ts.
  dateOfDemise: z.string().nullable().optional(),
  // ── Fields the client-details card shows but the edit modal couldn't reach.
  //    Free-text (not enums) where RTA imports supply arbitrary values, so an
  //    imported record round-trips through the editor without being mangled.
  maritalStatus: z.string().max(40).nullable().optional(),
  motherName: z.string().max(200).nullable().optional(),
  birthPlace: z.string().max(120).nullable().optional(),
  mobileRelation: z.string().max(40).nullable().optional(),
  emailRelation: z.string().max(40).nullable().optional(),
  modeOfHolding: z.string().max(40).nullable().optional(),
  householdType: z.string().max(40).nullable().optional(),
  taxStatus: z.string().max(60).nullable().optional(),
  kraName: z.string().max(120).nullable().optional(),
  fatcaStatus: z.enum(["pending", "verified", "expired"]).nullable().optional(),
  fatcaExpiryAt: z.string().nullable().optional(),
  /** Sheet view: what these fields showed when it was opened (lib/sheet/conflict-server.ts). */
  expected: z.record(z.string(), z.string()).optional(),
});

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    await assertInvestorAccess(session, (await params).id);
    const seesAll = can(session.roles, "investor.view.all", session.permissions);
    const seesAssigned = can(session.roles, "investor.view.assigned", session.permissions);
    if (!seesAll && !seesAssigned) {
      return NextResponse.json({ error: "forbidden: missing view capability" }, { status: 403 });
    }

    const result = await withTenant(session.tenantId, async (tx) => {
      const inv = (await tx.select().from(investors).where(and(eq(investors.id, id), eq(investors.tenantId, session.tenantId))).limit(1))[0];
      if (!inv) return null;

      // Enforce scope gating: branch heads → own branch; RMs → assigned only.
      const branchScoped =
        !session.roles.includes("owner") && session.roles.includes("branch_head") && !!session.branchId;
      if (!seesAll && branchScoped) {
        if (inv.branchId !== session.branchId) {
          throw Object.assign(new Error("forbidden: client is in another branch"), { status: 403 });
        }
      } else if (!seesAll && !session.mobile && seesAssigned && inv.rmId !== session.userId && !seesInsuranceClients(session)) {
        // (In the app assertInvestorAccess above already decided: the clients on their list.)
        throw Object.assign(new Error("forbidden: client not assigned to you"), { status: 403 });
      }

      const [foliosRows, sipsRows, goalsRows, commsRows, tasksRows, srRows] = await Promise.all([
        tx.select().from(folios).where(eq(folios.investorId, id)),
        tx.select().from(sips).where(eq(sips.investorId, id)),
        tx.select().from(goals).where(eq(goals.investorId, id)),
        tx
          .select()
          .from(communications)
          .where(eq(communications.investorId, id))
          .orderBy(desc(communications.createdAt))
          .limit(10),
        tx.select().from(tasks).where(eq(tasks.subjectId, id)).limit(20),
        tx.select().from(serviceRequests).where(eq(serviceRequests.investorId, id)).limit(20),
      ]);

      // Log PII access (DPDP requirement)
      await tx.insert(auditLog).values({
        tenantId: session.tenantId,
        actorUserId: session.userId,
        actorType: "user",
        action: "investor.view",
        entityType: "investor",
        entityId: id,
        piiAccessed: { pan: !!inv.pan, dob: !!inv.dob, address: !!inv.address } as any,
        reason: "investor 360 page",
      } as any);

      // The preview drawer shows the RM, the branch (by its master name) and
      // the health score. Health is scored live and the stored score kept
      // equal (lib/metrics/health.ts), so the drawer, the list and the client
      // page can never show two different numbers for one client.
      const [health, names] = await Promise.all([
        getClientHealth(tx, session.tenantId, id),
        tx.execute(sql`
          SELECT (SELECT name FROM users WHERE id = ${inv.rmId ?? null}::uuid AND tenant_id = ${session.tenantId}::uuid) AS rm_name,
                 (SELECT name FROM branches WHERE id = ${inv.branchId ?? null}::uuid AND tenant_id = ${session.tenantId}::uuid) AS branch_name
        `),
      ]);
      const nm = names.rows[0] as { rm_name: string | null; branch_name: string | null } | undefined;

      return {
        investor: { ...inv, ...(health ? { healthScore: health.score, healthBand: health.band } : {}) },
        rm: inv.rmId && nm?.rm_name ? { id: inv.rmId, name: nm.rm_name } : null,
        branch: inv.branchId && nm?.branch_name ? { id: inv.branchId, name: nm.branch_name } : null,
        health: health ? { score: health.score, band: health.band } : null,
        folios: foliosRows,
        sips: sipsRows,
        goals: goalsRows,
        communications: commsRows,
        tasks: tasksRows,
        serviceRequests: srRows,
      };
    });

    if (!result) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json(maskAmounts(session, result));
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();

    requireAny(session.roles, ["investor.edit.all", "investor.edit.assigned"], session.permissions);
    const editsAll = can(session.roles, "investor.edit.all", session.permissions);
    const parse = Patch.safeParse(await req.json().catch(() => ({})));
    if (!parse.success)
      return NextResponse.json({ error: "invalid body", issues: parse.error.issues }, { status: 400 });

    // Referred By's relationship, PAN and mobile belong to a firm's switch; without it they are ignored.
    const referralDetails = parse.data.referredByRelation !== undefined || parse.data.referredByPan !== undefined || parse.data.referredByMobile !== undefined
      ? await referralDetailsEnabled(session)
      : false;
    if (!referralDetails) {
      delete parse.data.referredByRelation;
      delete parse.data.referredByPan;
      delete parse.data.referredByMobile;
    }
    const identityNominees = parse.data.nominees
      ? (await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.[NOMINEE_IDENTITY_FLAG] === true
      : false;
    const expected = parse.data.expected;
    delete parse.data.expected;
    const result = await withIdempotentMutation(session, req, parse.data, async (tx) => {
      // Data scope: a client outside the viewer's book reads as not found.
      const scope = await investorScopeCondition(tx, session);
      const before = (await tx.select().from(investors).where(and(eq(investors.id, id), eq(investors.tenantId, session.tenantId), scope)).limit(1))[0];
      if (!before) return null;

      // The category must be one the firm has (Master settings). Saving the one the client
      // already holds is always fine, even if the firm has since switched it off.
      const categoryChanging =
        parse.data.clientCategory !== undefined &&
        String(parse.data.clientCategory ?? "").trim().toUpperCase() !== String(before.clientCategory ?? "").trim().toUpperCase();
      if (categoryChanging && (await categoryIsAuto(tx, session.tenantId))) {
        throw Object.assign(new Error("Client categories are set automatically from family AUM / SIP (Settings → Masters → Client Categories)."), { status: 409 });
      }
      if (parse.data.clientCategory && categoryChanging) {
        parse.data.clientCategory = await resolveCategory(tx, parse.data.clientCategory);
      }

      // Row scope. PATCH used to require investor.edit.all, a firm-wide
      // capability, so it never needed a per-row check. Now that an
      // assigned-only RM can edit, the check has to exist or widening the
      // capability would let any RM edit any client in the firm.
      if (!editsAll) {
        const branchScoped =
          !session.roles.includes("owner") && session.roles.includes("branch_head") && !!session.branchId;
        if (branchScoped) {
          if (before.branchId !== session.branchId) {
            throw Object.assign(new Error("forbidden: client is in another branch"), { status: 403 });
          }
        } else if (before.rmId !== session.userId && !(await isInsuranceTeamClient(tx, session, before.rmId))) {
          throw Object.assign(new Error("forbidden: client is not assigned to you"), { status: 403 });
        }
      }

      const clash = await findSheetClash(tx, { tenantId: session.tenantId, entityType: "investor", entityId: id, now: clientCells(before), expected });
      if (clash) return { clash } as const;

      // Reassigning the RM must stay inside the firm: a uuid from another tenant
      // is a valid uuid but would orphan the client under an RM who can't see
      // them. Verify the target user belongs to this tenant before assigning.
      if (parse.data.rmId !== undefined && parse.data.rmId !== before.rmId) {
        const [u] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, parse.data.rmId), eq(users.tenantId, session.tenantId)))
          .limit(1);
        if (!u) return "bad_rm" as const;
      }

      // PAN. Never cleared — the RTA import and the duplicate check find the
      // client by it — and never written over an import key: a minor filed
      // under the guardian's PAN keeps `MINOR:<guardian>:<name>`, and a minor
      // keyed on their own PAN keeps the MINOR: prefix. A PAN another client
      // holds is refused the way the unique index would refuse it, with a
      // message instead of a constraint error (and no name: that client may be
      // outside the editor's book).
      const { pan: typedPan, addressAsOpened, ...fields } = parse.data;
      if (fields.address && addressAsOpened) {
        fields.address = mergeAddress(before.address, addressAsOpened, fields.address);
      }
      const panPatch: { pan?: string } = {};
      // Set when a client filed as a minor takes their own PAN at 18 or older:
      // the key they were filed under, remembered for the registrar import.
      let leftMinorKey: string | null = null;
      const pan = (typedPan ?? "").replace(/\s+/g, "").toUpperCase();
      if (pan && pan !== ownPan(before.pan)) {
        if (!PAN_RE.test(pan)) return "bad_pan" as const;
        const minorKey = isMinorKey(before.pan);
        const grownUp = isGrownUp(parse.data.dob !== undefined ? parse.data.dob : before.dob);
        const minor = minorKey && !grownUp;
        if (minor && !ownPan(before.pan)) return "pan_locked" as const;
        if (minorKey && grownUp) {
          if (isGuardiansPan(pan, before.pan, before.typeDetails as { guardian?: { pan?: string } } | null)) return "pan_guardian" as const;
          leftMinorKey = before.pan;
        }
        const next = minor ? `MINOR:${pan}` : pan;
        if ((before as any).dedupPan !== false) {
          const clash = await tx.execute(sql`
            SELECT 1 FROM investors
            WHERE tenant_id = ${session.tenantId}::uuid AND id <> ${id}::uuid
              AND dedup_pan AND pan = ${next}
            LIMIT 1`);
          if (clash.rows.length) return "pan_taken" as const;
        }
        panPatch.pan = next;
      }

      // Stamp KYC audit fields when any KYC-related column is touched.
      const touchingKyc =
        parse.data.kycStatus !== undefined ||
        parse.data.nameAsPerPan !== undefined ||
        parse.data.panAadhaarLinkStatus !== undefined ||
        parse.data.residencyStatus !== undefined ||
        parse.data.aadhaarLast4 !== undefined ||
        parse.data.kycValidatedAt !== undefined ||
        parse.data.ckycNumber !== undefined ||
        parse.data.ckycExpiryAt !== undefined;

      // Recompute persisted health from the post-patch state — many edited
      // fields (KYC, nominee, bank, risk profile, review dates) feed the score.
      // Mirror the first nominee / bank entry into the legacy single columns so
      // existing readers (PDFs, proposals, the health score) keep working.
      const mirror: Record<string, unknown> = {};
      if (parse.data.nominees) {
        const n0 = parse.data.nominees[0];
        mirror.nomineeName = n0?.name ?? null;
        mirror.nomineeRelation = n0?.relation ?? null;
        mirror.nomineeDob = n0?.dob ?? null;
      }
      if (parse.data.bankAccounts) {
        const b0 = parse.data.bankAccounts[0];
        mirror.bankName = b0?.bankName ?? null;
        mirror.bankAccountNumberMasked = b0?.accountMasked ?? null;
        mirror.bankIfsc = b0?.ifsc ?? null;
      }
      // The client type decides what the record may hold
      // (lib/investors/client-types.ts). Only an individual can nominate: for
      // a minor, an HUF or an entity a nominee list is not written — and what
      // is already on file is left alone, not deleted. A minor is flagged as
      // one, and a type that cannot hold jointly holds singly.
      const askedType = (parse.data.investorCategory ?? (before as any).investorCategory ?? "individual") as string;
      const nextType = leftMinorKey && askedType === "minor" ? "individual" : askedType;
      const nominating = canNominate(nextType);
      if (!nominating) {
        for (const k of ["nominees", "nomineeName", "nomineeRelation", "nomineeDob"] as const) {
          delete (fields as any)[k];
          delete mirror[k];
        }
      }
      const typePatch: Record<string, unknown> = {};
      if (parse.data.typeDetails !== undefined || parse.data.investorCategory !== undefined) {
        typePatch.typeDetails = cleanTypeDetails(nextType, overStoredDetails(parse.data.typeDetails, (before as any).typeDetails));
      }
      delete (fields as any).typeDetails;
      if (parse.data.investorCategory !== undefined) typePatch.isMinor = nextType === "minor";
      if ((parse.data.investorCategory !== undefined || parse.data.modeOfHolding !== undefined) && singleHoldingOnly(nextType)) {
        typePatch.modeOfHolding = "Single";
      }
      // An adult with their own PAN is not a minor, whatever the record said.
      if (leftMinorKey) {
        typePatch.isMinor = false;
        if (nextType !== askedType) {
          typePatch.investorCategory = nextType;
          typePatch.typeDetails = cleanTypeDetails(nextType, overStoredDetails(parse.data.typeDetails, (before as any).typeDetails));
        }
      }

      // A minor's guardian as a client: the one picked, else the client whose
      // PAN is the guardian PAN typed. The minor then carries the guardian's
      // risk profile (a database rule, migration 0234).
      delete (fields as any).guardianInvestorId;
      if (nextType === "minor") {
        let gid: string | null | undefined = parse.data.guardianInvestorId;
        if (gid) {
          const ok = (await tx.execute(sql`
            SELECT 1 FROM investors WHERE id = ${gid}::uuid AND tenant_id = ${session.tenantId}::uuid
              AND id <> ${id}::uuid AND deleted_at IS NULL`)).rows.length;
          if (!ok) gid = undefined;
        } else if (gid === undefined && !(before as any).guardianInvestorId) {
          const gp = String(((typePatch.typeDetails ?? (before as any).typeDetails) as any)?.guardian?.pan ?? "").trim().toUpperCase();
          if (gp) {
            const g = (await tx.execute(sql`
              SELECT id FROM investors WHERE tenant_id = ${session.tenantId}::uuid AND pan = ${gp}
                AND id <> ${id}::uuid AND deleted_at IS NULL AND merged_into_id IS NULL
              ORDER BY dedup_pan DESC LIMIT 1`)).rows[0] as { id: string } | undefined;
            gid = g?.id;
          }
        }
        if (gid !== undefined) typePatch.guardianInvestorId = gid;
      }

      // What the family owns is not the member's to edit: the head's address.
      // Its review frequency they may change for themselves (noted below, so
      // lib/families/shared-details.ts leaves it alone).
      let familyCadence: ReviewFrequency | null = null;
      if ((before as any).familyId) {
        const shared = await familySharedDetails(tx, (before as any).familyId);
        if (shared.address && shared.headId !== id) delete (fields as any).address;
        familyCadence = shared.reviewFrequency;
      }

      delete (fields as { referredByInvestorId?: unknown }).referredByInvestorId;
      delete (fields as { referralClientName?: unknown }).referralClientName;
      for (const k of ["referredByRelation", "referredByPan", "referredByMobile"] as const) delete (fields as Record<string, unknown>)[k];
      const referredBy = await referredByEdit(tx, session, id, before.referredByInvestorId, parse.data);
      if (referredBy === "self") return "referrer_self" as const;
      if (referredBy === "not_found") return "referrer_not_found" as const;

      const merged = { ...before, ...fields, ...panPatch, ...mirror, ...typePatch };
      const health = healthFields(merged as any);

      // When the review cadence changes (preset OR custom days), re-derive the
      // next review date from the last review (or onboarding, or today) so the
      // "Next review" reminder reflects it. Clearing both cadence fields clears
      // nextReviewAt → the client stops appearing in review-due reminders.
      const reviewPatch: Record<string, unknown> = {};
      // Explicit lastReviewAt (timestamp column → coerce the YYYY-MM-DD string).
      if (parse.data.lastReviewAt !== undefined) {
        reviewPatch.lastReviewAt = parse.data.lastReviewAt ? new Date(parse.data.lastReviewAt) : null;
      }
      if (parse.data.reviewFrequency !== undefined || parse.data.reviewFrequencyDays !== undefined || parse.data.lastReviewAt !== undefined) {
        const rf = parse.data.reviewFrequency !== undefined ? parse.data.reviewFrequency : ((before as any).reviewFrequency ?? null);
        const rfd = parse.data.reviewFrequencyDays !== undefined ? parse.data.reviewFrequencyDays : ((before as any).reviewFrequencyDays ?? null);
        // Recompute from the NEW last-review date when one was just supplied —
        // otherwise logging a completed review would leave the next one derived
        // from the stale previous date.
        const newLast = reviewPatch.lastReviewAt as Date | null | undefined;
        const base =
          newLast instanceof Date
            ? newLast
            : before.lastReviewAt
              ? new Date(before.lastReviewAt as any)
              : (before as any).onboardedAt
                ? new Date((before as any).onboardedAt)
                : new Date();
        reviewPatch.nextReviewAt = computeNextReview(base, rf, rfd);
        if (parse.data.reviewFrequency !== undefined || parse.data.reviewFrequencyDays !== undefined) {
          reviewPatch.ownReviewFamilyId = differsFromFamilyCadence(familyCadence, rf as ReviewFrequency | null, rfd)
            ? before.familyId
            : null;
        }
      }
      // An explicitly-set next review ALWAYS wins over the derived value above —
      // assigned last so it overwrites whatever the cadence computed.
      if (parse.data.nextReviewAt !== undefined) {
        reviewPatch.nextReviewAt = parse.data.nextReviewAt ? new Date(parse.data.nextReviewAt) : null;
      }

      // onboardedAt is a timestamp column — coerce the YYYY-MM-DD string to a
      // Date (Drizzle's date column takes anniversaryDate as a string directly).
      const datePatch: Record<string, unknown> = {};
      const demiseDay = parse.data.dateOfDemise === undefined ? undefined : (parse.data.dateOfDemise || "").slice(0, 10) || null;
      if (demiseDay) {
        const bad = demiseDateError(demiseDay, (parse.data.dob as string | undefined) ?? before.dob);
        if (bad) return { badDemise: bad } as const;
      }
      if (demiseDay !== undefined) datePatch.dateOfDemise = demiseDay;
      if (parse.data.onboardedAt !== undefined) {
        datePatch.onboardedAt = parse.data.onboardedAt ? new Date(parse.data.onboardedAt) : null;
      }

      const after = await tx
        .update(investors)
        .set({
          ...fields,
          ...panPatch,
          ...reviewPatch,
          ...datePatch,
          ...mirror,
          ...typePatch,
          ...(referredBy ?? {}),
          ...referredByDetailsPatch(parse.data, referredBy),
          ...(parse.data.uccCodes !== undefined ? { uccCodes: cleanUccCodes(parse.data.uccCodes) } : {}),
          updatedAt: new Date(),
          ...(touchingKyc
            ? { kycLastUpdatedBy: session.userId }
            : {}),
          ...health,
        } as any)
        .where(and(eq(investors.id, id), eq(investors.tenantId, session.tenantId)))
        .returning();

      // Re-score with the full inputs (the open-SR-breach flag included), so the
      // stored score equals what the client page and the drawer show.
      await getClientHealth(tx, session.tenantId, id);

      if (referredBy) await moveReferrerOnSourceLeads(tx, session.tenantId, id, referredBy);
      // Clients picked under Referrals are referred BY this client (and un-tagged when taken off).
      if (parse.data.referrals !== undefined) {
        await syncReferralLinks(tx, session, { id, name: after[0]?.name ?? before.name }, before.referrals, parse.data.referrals);
      }
      if (leftMinorKey) {
        await tx.execute(sql`UPDATE investors SET rta_minor_key = ${leftMinorKey} WHERE id = ${id}::uuid AND tenant_id = ${session.tenantId}::uuid`);
      }

      // A family head's new address is every member's new address.
      if ((fields as any).address !== undefined) {
        const headed = await familyHeadedBy(tx, session.tenantId, id);
        if (headed) {
          await applyFamilySharedDetails(tx, {
            tenantId: session.tenantId, familyId: headed, actorUserId: session.userId, reason: "head_address_changed",
          });
        }
      }

      // Advance the lead-to-client blueprint when this edit is the real-world
      // signal for a journey milestone (UCC activated / mandate registered).
      // Previously the onboarding tracker only moved on a manual click — a
      // client's actual UCC/mandate data changing here never touched it, so
      // the tracker silently fell behind the real state. Same forward-only
      // guard pattern as /api/investors/[id]/kyc/verify: only fires from a
      // stage strictly BEFORE the milestone, so re-saving an already-active
      // client's record can never drag the blueprint backward.
      const afterRow = after[0] as typeof before | undefined;
      if (afterRow) {
        const uccJustActivated = !before.bseUccCode && !!afterRow.bseUccCode;
        const mandateJustActivated = before.mandateStatus !== "active" && afterRow.mandateStatus === "active";
        const mandateJustRejected = before.mandateStatus !== "rejected" && afterRow.mandateStatus === "rejected";

        if (uccJustActivated || mandateJustActivated || mandateJustRejected) {
          try {
            const leadId = await resolveLeadIdForInvestor(tx, id);
            if (leadId) {
              const cur = await tx.execute(
                sql`SELECT current_stage_key FROM lead_blueprint_instances WHERE tenant_id = ${session.tenantId}::uuid AND lead_id = ${leadId}::uuid LIMIT 1`
              );
              const stage = (cur.rows[0] as any)?.current_stage_key as string | undefined;

              if (uccJustActivated && stage && PRE_UCC_STAGES.has(stage)) {
                await autoAdvance(tx, session.tenantId, leadId, "ucc.activated", {
                  remarks: "Auto: UCC code recorded on the client.",
                });
              } else if (mandateJustActivated && stage && PRE_MANDATE_STAGES.has(stage)) {
                await autoAdvance(tx, session.tenantId, leadId, "mandate.activated", {
                  remarks: "Auto: mandate marked active on the client.",
                });
              } else if (mandateJustRejected && stage === "mandate_create") {
                await autoAdvance(tx, session.tenantId, leadId, "mandate.rejected", {
                  remarks: "Auto: mandate marked rejected on the client.",
                });
              }
            }
          } catch {
            /* best-effort — never block the client edit on a blueprint hiccup */
          }
        }
      }

      await tx.insert(eventsOutbox).values({
        tenantId: session.tenantId,
        kind: "investor.updated",
        entityType: "investor",
        entityId: id,
        before: before as any,
        after: after[0] as any,
        meta: { userId: session.userId } as any,
      } as any);

      // Attribute the edit on the audit trail so "last modified by" reflects it
      // (the change-log drawer + RecordProvenance read this).
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "investor.update",
        entityType: "investor",
        entityId: id,
        before: before as any,
        after: after[0] as any,
        ...clientMetaFromHeaders(req.headers),
      });

      // Register any newly-uploaded nominee PAN files as client documents.
      if (nominating) await registerNomineePanDocs(tx, session.tenantId, id, parse.data.nominees, session.userId, identityNominees);

      // A member's KYC/nominee/risk/etc. feeds its family's health too —
      // re-score the family this investor belongs to (no-op if unlinked).
      await recomputeFamilyHealthForInvestor(tx, id);

      // A family has one RM: a new RM on any member is the whole family's new RM.
      if (parse.data.rmId && parse.data.rmId !== before.rmId) {
        await setFamilyRmFromClient(tx, {
          tenantId: session.tenantId, investorId: id, rmId: parse.data.rmId, actorUserId: session.userId,
        });
      }

      // A newly recorded date of demise stops the client's SIPs and pending
      // orders; clearing it (a mistake) makes an Inactive client Active again.
      let demise: DemiseEffects | undefined;
      const hadDemise = before.dateOfDemise ?? null;
      if (demiseDay && demiseDay !== hadDemise) {
        demise = await applyDemise(tx, { tenantId: session.tenantId, investorId: id, actorUserId: session.userId, day: demiseDay });
      } else if (parse.data.status === "inactive" && before.status !== "inactive" && !before.mergedIntoId) {
        // Marked Inactive by hand: the client stops transacting.
        demise = await applyInactive(tx, { tenantId: session.tenantId, investorId: id, actorUserId: session.userId });
      } else if (demiseDay === null && hadDemise) {
        await clearDemise(tx, { tenantId: session.tenantId, investorId: id, actorUserId: session.userId });
      }

      return demise ? { ...after[0], demise } : after[0];
    });

    if (result && typeof result === "object" && "badDemise" in result) {
      return NextResponse.json({ error: (result as { badDemise: string }).badDemise, field: "dateOfDemise" }, { status: 400 });
    }
    if (result && typeof result === "object" && "clash" in result) return NextResponse.json(clashBody((result as { clash: SheetClash }).clash), { status: 409 });
    if (result === "bad_rm") return NextResponse.json({ error: "selected RM is not a user in this firm" }, { status: 400 });
    if (result === "bad_pan") return NextResponse.json({ error: "PAN should look like ABCDE1234F.", field: "pan" }, { status: 400 });
    if (result === "pan_locked")
      return NextResponse.json({ error: "This client is filed under the guardian's PAN. Their own PAN can be entered once the date of birth shows they are 18.", field: "pan" }, { status: 400 });
    if (result === "pan_guardian")
      return NextResponse.json({ error: "That is the guardian's PAN. Enter the client's own PAN.", field: "pan" }, { status: 400 });
    if (result === "pan_taken") return NextResponse.json({ error: PAN_TAKEN, field: "pan" }, { status: 409 });
    if (result === "referrer_self") return NextResponse.json({ error: "A client cannot be their own referrer.", field: "referredByInvestorId" }, { status: 400 });
    if (result === "referrer_not_found") return NextResponse.json({ error: "That client was not found in your book.", field: "referredByInvestorId" }, { status: 400 });
    if (!result) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json(maskAmounts(session, result));
  } catch (err: any) {
    // The unique index is the backstop when two saves race past the check above.
    const pg = `${err?.message ?? ""} ${err?.cause?.message ?? ""} ${err?.cause?.constraint ?? ""}`;
    if (pg.includes("investors_tenant_pan_unique")) return NextResponse.json({ error: PAN_TAKEN, field: "pan" }, { status: 409 });
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();

    // Permanent erasure is far more dangerous than an edit — gate on the narrow
    // delete capability (owner / compliance), not the broad edit.all.
    requireCap(session.roles, "investor.delete", session.permissions);
    // Default delete = soft-delete into the Trash bin (recoverable until the
    // retention window elapses). `?purge=1` (Trash → "Delete permanently") does
    // the irreversible hard delete + cascade.
    const purge = req.nextUrl.searchParams.get("purge") === "1";

    const outcome = await withTenant(session.tenantId, async (tx) => {
      // Data scope (also covers a trashed client being purged).
      const scope = await investorScopeCondition(tx, session);
      const [inv] = await tx
        .select({ name: investors.name, pan: investors.pan })
        .from(investors)
        .where(and(eq(investors.id, id), eq(investors.tenantId, session.tenantId), scope))
        .limit(1);
      if (!inv) return "not_found" as const;

      // A client who still holds money with the registrar is never trashed or
      // purged (lib/investors/holds-money.ts): a duplicate is merged, a client
      // who left is marked Closed / Exited.
      const holders = await clientsHoldingMoney(tx, session.tenantId, [id]);
      if (holders.length) return { holds: holdersMessage(holders) };

      if (!purge) {
        // ── Soft delete → Trash bin. Preserves the whole owned-data subgraph so
        // recovery (clearing deleted_at) restores the client intact.
        await tx
          .update(investors)
          .set({ deletedAt: new Date(), deletedBy: session.userId, updatedAt: new Date() } as any)
          .where(and(eq(investors.id, id), eq(investors.tenantId, session.tenantId)));
        await tx.insert(auditLog).values({
          tenantId: session.tenantId,
          actorUserId: session.userId,
          action: "investor.trash",
          entityType: "investor",
          entityId: id,
          before: { name: inv.name, pan: inv.pan } as any,
        } as any);
        return "trashed" as const;
      }

      // Audit BEFORE the row + its owned-data subgraph are removed.
      await tx.insert(auditLog).values({
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "investor.delete",
        entityType: "investor",
        entityId: id,
        before: { name: inv.name, pan: inv.pan } as any,
      } as any);

      // Documents link to the client polymorphically (no FK), so the cascade
      // won't reach them — remove them explicitly.
      await tx
        .delete(complianceDocuments)
        .where(
          and(
            eq(complianceDocuments.tenantId, session.tenantId),
            eq(complianceDocuments.relatedEntityType, "investor"),
            eq(complianceDocuments.relatedEntityId, id)
          )
        );

      // Non-FK references: these tables point at the client by a plain uuid, so
      // the FK cascade (migration 0131) never reaches them. Remove the client's
      // rows explicitly so NO module keeps orphaned data after a purge; detach
      // (null) the pointers on records that legitimately outlive the client
      // (leads that converted from/were referred by them, family primary anchor,
      // and any minor whose guardian was this client).
      const T = session.tenantId;
      await tx.delete(tasks).where(and(eq(tasks.tenantId, T), eq(tasks.relatedInvestorId, id)));
      await tx.delete(reviewMeetings).where(and(eq(reviewMeetings.tenantId, T), eq(reviewMeetings.investorId, id)));
      await tx.delete(sipRejections).where(and(eq(sipRejections.tenantId, T), eq(sipRejections.investorId, id)));
      await tx.delete(onboardingPipelines).where(and(eq(onboardingPipelines.tenantId, T), eq(onboardingPipelines.investorId, id)));
      await tx.delete(riskProfileResponses).where(and(eq(riskProfileResponses.tenantId, T), eq(riskProfileResponses.investorId, id)));
      await tx.delete(activities).where(and(eq(activities.tenantId, T), eq(activities.subjectType, "investor"), eq(activities.subjectId, id)));
      await tx.delete(shareTokens).where(and(eq(shareTokens.tenantId, T), eq(shareTokens.subjectType, "investor"), eq(shareTokens.subjectId, id)));
      await tx.delete(financialDiscoveries).where(and(eq(financialDiscoveries.tenantId, T), eq(financialDiscoveries.subjectType, "investor"), eq(financialDiscoveries.subjectId, id)));
      await tx.update(leads).set({ convertedInvestorId: null } as any).where(and(eq(leads.tenantId, T), eq(leads.convertedInvestorId, id)));
      await tx.update(leads).set({ referredByInvestorId: null } as any).where(and(eq(leads.tenantId, T), eq(leads.referredByInvestorId, id)));
      await tx.update(families).set({ primaryInvestorId: null } as any).where(and(eq(families.tenantId, T), eq(families.primaryInvestorId, id)));
      await tx.update(investors).set({ guardianInvestorId: null } as any).where(and(eq(investors.tenantId, T), eq(investors.guardianInvestorId, id)));

      // Permanent hard delete — folios/transactions/sips/proposals/goals/etc.
      // cascade automatically (migration 0131).
      await tx
        .delete(investors)
        .where(and(eq(investors.id, id), eq(investors.tenantId, session.tenantId)));
      return "ok" as const;
    });
    if (outcome === "not_found") return NextResponse.json({ error: "not found" }, { status: 404 });
    if (typeof outcome === "object") return NextResponse.json({ error: outcome.holds, holdsMoney: true }, { status: 409 });
    return NextResponse.json({ ok: true, trashed: outcome === "trashed" });
  } catch (err: any) {
    return handleApiError(err);
  }
}
