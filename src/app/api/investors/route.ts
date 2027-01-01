import { handleApiError, isUniqueViolation } from "@/lib/api/error-handler";
/**
 * Investors collection.
 *
 *   GET  /api/investors?q=&segment=&page=&limit=  — list with search + filter
 *        &view=kanban — the Clients board: one window of 300, each row with
 *        its onboarding stage (stageKey) and source lead (leadId), as the
 *        web board reads them
 *   POST /api/investors                            — create new investor
 */

import { NextRequest, NextResponse } from "next/server";
import { v4 as uuid } from "uuid";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { resolveCategory } from "@/lib/investors/client-categories-server";
import { applyCategoryRules, categoryIsAuto } from "@/lib/investors/category-rules-server";
import { requireSession } from "@/lib/auth/session";
import { maskAmounts } from "@/lib/investors/amounts";
import { require as requireCap, requireAny, can } from "@/lib/auth/rbac";
import { assertActiveLicense, assertModuleEnabled, assertInvestorQuota, loadTenantLicense } from "@/lib/auth/license";
import { NOMINEE_IDENTITY_FLAG } from "@/lib/investors/nominee-identity";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { buildInvestorConditions } from "@/lib/investors/list-filters";
import { investorScopeCondition, investorScopeSql } from "@/lib/investors/access";
import { existingClientForPan } from "@/lib/investors/client-return";
import { BUSINESS_TYPE, isBusinessType } from "@/lib/investors/business-record";
import { healthFields } from "@/lib/investors/health";
import { NomineesArray } from "@/lib/investors/nominee";
import { ReferralsArray } from "@/lib/investors/referral";
import { syncReferralLinks } from "@/lib/investors/referred-by";
import { INSURANCE_LEADS_FLAG } from "@/lib/insurance/leads/core";
import { registerNomineePanDocs } from "@/lib/investors/nominee-docs";
import { CLIENT_TYPE_KEYS, TypeDetailsSchema, canNominate, cleanTypeDetails, singleHoldingOnly } from "@/lib/investors/client-types";
import { computeNextReview } from "@/lib/investors/review-cadence";
import { applyFamilySharedDetails, ensureFamilyReviewFrequency } from "@/lib/families/shared-details";
import { familyAddressEnabled } from "@/lib/families/address-server";
import { loadCustomFieldDefs, sanitizeCustomFields } from "@/lib/custom-fields/values";
import { groupCodeFamilyEnabled, mapClientByGroupCode } from "@/lib/families/group-code";
import { applyRiskCategory, RISK_CATEGORIES } from "@/lib/risk-profile/apply";
import { cleanUccCodes } from "@/lib/investors/ucc";
import { investors, eventsOutbox } from "@/db/schema";
import { familyHeadRmId } from "@/lib/families/head-rm";
import { applyDemise, demiseDateError } from "@/lib/investors/demise";

export const dynamic = "force-dynamic";

const CreateBody = z.object({
  name: z.string().min(2).max(200),
  // Required, except for a minor filed under the guardian's PAN (below).
  pan: z.union([z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "invalid PAN"), z.literal("")]).optional(),
  nominees: NomineesArray,
  referrals: ReferralsArray,
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().optional(),
  alternatePhone: z.string().optional(),
  whatsappPhone: z.string().optional(),
  dob: z.string().optional(),
  gender: z.enum(["M", "F", "O"]).optional(),
  occupation: z.string().optional(),
  incomeRange: z.string().optional(),
  segmentTag: z.enum(["HNI", "Affluent", "Retail", "NRI", "Corporate"]).optional(),
  investorCategory: z.enum(CLIENT_TYPE_KEYS).default("individual"),
  /** What the client type adds (guardian, Karta, entity, NRI…) — lib/investors/client-types.ts. */
  typeDetails: TypeDetailsSchema.optional(),
  /** A minor's guardian who is a client too (else found by the guardian PAN). */
  guardianInvestorId: z.string().uuid().optional(),
  rmId: z.string().uuid().optional(),
  familyId: z.string().uuid().optional(),
  bseUccCode: z.string().optional(),
  nseCanCode: z.string().optional(),
  uccCodes: z.array(z.string()).optional(),
  mandateStatus: z
    .enum(["none", "pending", "active", "expired", "rejected", "cancelled"])
    .optional(),
  mandateRefNo: z.string().optional(),
  status: z
    .enum(["active", "dormant", "inactive", "redemption_risk", "closed"])
    .default("active"),
  notes: z.string().optional(),
  address: z
    .object({
      line1: z.string().optional(),
      city: z.string().optional(),
      state: z.string().optional(),
      pincode: z.string().optional(),
      country: z.string().optional(),
    })
    .optional(),

  // ── Extended client-master fields (Batch 2) — all optional. ──
  employerName: z.string().optional(), // Company Name
  aadhaarLast4: z.string().max(4).optional(),
  // A code from the firm's Client Categories master (checked below, against its list).
  clientCategory: z.string().trim().min(1).max(6).optional(),
  kycStatus: z
    .enum(["pending", "registered", "verified", "validated", "hold", "rejected", "expired", "re_kyc_required"])
    .optional(),
  taxStatus: z.string().optional(),
  residencyStatus: z.enum(["indian_resident", "nri", "oci", "pio", "foreign_national"]).optional(),
  maritalStatus: z.string().optional(),
  modeOfHolding: z.string().optional(),
  anniversaryDate: z.string().optional(),
  dateOfDemise: z.string().optional(),
  birthPlace: z.string().optional(),
  motherName: z.string().optional(),
  mobileRelation: z.string().optional(),
  emailRelation: z.string().optional(),
  referralClientName: z.string().optional(),
  familyOwnerName: z.string().optional(),
  householdType: z.string().optional(), // "Family or Individual"
  onboardedAt: z.string().optional(), // Date of Onboarding
  lastReviewAt: z.string().optional(), // Last Meeting Date
  nextReviewAt: z.string().optional(), // Next Meeting Date
  reviewFrequency: z.enum(["monthly", "quarterly", "half_yearly", "annual"]).optional(),
  // Second / joint holder.
  secondHolderFirstName: z.string().optional(),
  secondHolderLastName: z.string().optional(),
  secondHolderOccupation: z.string().optional(),
  secondHolderCompanyName: z.string().optional(),
  secondHolderBirthPlace: z.string().optional(),
  secondHolderMotherName: z.string().optional(),
  secondHolderMaritalStatus: z.string().optional(),
  /** MFD-defined custom fields — sanitized against the firm's definitions. */
  customFields: z.record(z.string(), z.any()).optional(),
  /** Risk-profile category — auto-creates a risk_profile_responses record. */
  riskProfile: z.enum(RISK_CATEGORIES).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    // Plan gate: a tenant whose package excludes the client module can't reach
    // the data by hitting the API directly (the sidebar already hides it).
    await assertModuleEnabled(session.tenantId, "client_master", session.roles);
    // Block roles with no investor visibility (e.g. marketing per spec § 3)
    const seesAll = can(session.roles, "investor.view.all", session.permissions);
    const seesAssigned = can(session.roles, "investor.view.assigned", session.permissions);
    if (!seesAll && !seesAssigned) {
      return NextResponse.json({ error: "forbidden: missing investor.view" }, { status: 403 });
    }

    const url = new URL(req.url);
    // Full web-parity filter set (q, segment, category, tier, status, kyc, rm,
    // gaps, quick-filters, created date range) via the SAME builder the web list
    // + Excel export use, so mobile and web return identical rows.
    const sp: Record<string, string | undefined> = {};
    url.searchParams.forEach((v, k) => {
      sp[k] = v;
    });
    const kanban = url.searchParams.get("view") === "kanban";
    const page = kanban ? 0 : Math.max(0, Number(url.searchParams.get("page") ?? "0"));
    const limit = kanban ? 300 : Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? "50")));
    const offset = page * limit;

    // Sort — mirrors InvestorSortSelect (aum / created / name / sip / health / review).
    const SORT_COLS: Record<string, any> = {
      aum: investors.aum,
      created: investors.createdAt,
      name: investors.name,
      sip: investors.activeSipAmount,
      health: investors.healthScore,
      review: investors.nextReviewAt,
    };
    const sortCol = SORT_COLS[url.searchParams.get("sort") ?? "created"] ?? investors.createdAt;
    const dir = url.searchParams.get("dir") === "asc" ? asc : desc;

    const result = await withTenant(
      session.tenantId,
      async (tx) => {
        const conditions: any[] = buildInvestorConditions(sp, session.userId);
        // Never list records merged into another client (the retired duplicate).
        conditions.push(isNull(investors.mergedIntoId));
        // Scope: branch heads → their whole branch; assigned-only RMs → their
        // book. Shared with the list page and the Excel export so all three
        // return the same rows.
        const scope = await investorScopeCondition(tx, session);
        if (scope) conditions.push(scope);
        const where = and(...conditions);
        const rows = await tx
          .select()
          .from(investors)
          .where(where as any)
          // The id settles ties, or a page could repeat a client and skip another.
          .orderBy(dir(sortCol), investors.id)
          .limit(limit)
          .offset(offset);

        const countRes = await tx
          .select({ c: sql<number>`count(*)::int` })
          .from(investors)
          .where(where as any);

        if (kanban && rows.length > 0) {
          // The same lookup as the web Clients board: the stage lives on the
          // source lead's blueprint instance, carried through conversion. A
          // client with no source lead reads as Active Client and can't move.
          const stageRows = await tx.execute(sql`
            SELECT l.id AS lead_id, l.converted_investor_id AS investor_id,
                   lbi.current_stage_key AS stage_key
            FROM leads l
            INNER JOIN lead_blueprint_instances lbi ON lbi.lead_id = l.id
            WHERE l.tenant_id = ${session.tenantId}
              AND l.converted_investor_id IN (${sql.join(rows.map((r) => sql`${r.id}::uuid`), sql`, `)})
          `);
          const stageMap = new Map<string, { leadId: string; stageKey: string }>();
          for (const row of stageRows.rows as any[]) stageMap.set(row.investor_id, { leadId: row.lead_id, stageKey: row.stage_key });
          const withStage = rows.map((r) => ({
            ...r,
            leadId: stageMap.get(r.id)?.leadId ?? null,
            stageKey: stageMap.get(r.id)?.stageKey ?? "add_in_review_sheet",
          }));
          return { rows: maskAmounts(session, withStage), total: Number(countRes[0]?.c ?? 0), page, limit };
        }

        return { rows: maskAmounts(session, rows), total: Number(countRes[0]?.c ?? 0), page, limit };
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );

    return NextResponse.json(result);
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    // An RM creates clients into their OWN book — requiring investor.edit.all
    // (back_office / ops only) blocked every RM and team member from adding a
    // client at all. Assigned-only callers are pinned to themselves below.
    requireAny(session.roles, ["investor.edit.all", "investor.edit.assigned"], session.permissions);
    const canAssignAnyRm = can(session.roles, "investor.edit.all", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const flags = (await loadTenantLicense(session.tenantId, session.roles)).featureFlags;
    const identityNominees = flags?.[NOMINEE_IDENTITY_FLAG] === true;
    // Plan client-count gate — enforce the maxInvestors the package advertises.
    await assertInvestorQuota(session.tenantId, session.roles, 1);

    const parse = CreateBody.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) {
      return NextResponse.json({ error: "invalid body", issues: parse.error.issues }, { status: 400 });
    }
    const body = parse.data;
    if (body.dateOfDemise) {
      const bad = demiseDateError(body.dateOfDemise.slice(0, 10), body.dob);
      if (bad) return NextResponse.json({ error: bad, field: "dateOfDemise" }, { status: 400 });
    }

    // A minor is filed the way the registrar import files one (lib/rta/import.ts):
    // MINOR:<own PAN>, or — with no PAN of their own — MINOR:<guardian PAN>:<NAME>,
    // so a later import finds this client instead of creating a second one.
    const typedPan = (body.pan ?? "").trim().toUpperCase();
    let storedPan: string | null;
    if (body.investorCategory === "minor") {
      const gp = (body.typeDetails?.guardian?.pan ?? "").trim().toUpperCase();
      if (typedPan) storedPan = `MINOR:${typedPan}`;
      else if (gp) storedPan = `MINOR:${gp}:${body.name.toUpperCase().replace(/[^A-Z0-9]/g, "")}`;
      else return NextResponse.json({ error: "A minor needs their own PAN or the guardian's PAN.", field: "pan" }, { status: 400 });
    } else {
      // An insurance client is often only a name and a number: the PAN can follow on the client page.
      if (!typedPan && flags?.[INSURANCE_LEADS_FLAG] !== true) return NextResponse.json({ error: "PAN is required.", field: "pan" }, { status: 400 });
      storedPan = typedPan || null;
    }

    // A PAN already in the CRM is never a second client. Someone who left
    // (Exited / Closed) is brought back, someone in the Trash restored — with
    // their history, family and documents — rather than typed in again
    // (lib/investors/client-return.ts).
    const existing = storedPan && await withTenant(session.tenantId, async (tx) => {
      const visible = await investorScopeSql(tx, session, "i2").catch(() => sql`FALSE`);
      return existingClientForPan(tx, session.tenantId, storedPan, visible, isBusinessType(body.investorCategory));
    }, { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles });
    if (existing) {
      const error =
        existing.state === "trash"
          ? "This client was deleted and is in the Trash. Restore them to bring back their history."
          : existing.state === "exited"
            ? "This client is already in the CRM, marked as exited. Reactivate them instead of adding them again."
            : "A client with this PAN already exists.";
      return NextResponse.json({ error, field: "pan", existing }, { status: 409 });
    }

    const id = uuid();
    const clientMeta = clientMetaFromHeaders(req.headers);
    const groupCodes = !body.familyId && !!body.customFields && (await groupCodeFamilyEnabled(session));
    const ownFamilyDetails = body.familyId || groupCodes ? await familyAddressEnabled(session) : false;
    await withTenant(session.tenantId, async (tx) => {
      // Sanitize firm custom fields against their definitions before storing.
      const cfDefs = await loadCustomFieldDefs(tx, session.tenantId, "investor");
      const customFields = sanitizeCustomFields(cfDefs, body.customFields);
      // A firm that grades clients automatically sets the category itself (below).
      const clientCategory = body.clientCategory && !(await categoryIsAuto(tx, session.tenantId)) ? await resolveCategory(tx, body.clientCategory) : null;

      // Assigned-only callers may only create into their own book, so a
      // supplied rmId is ignored for them. A client created straight into a
      // family takes the family head's RM by default (lib/families/head-rm),
      // unless someone allowed to choose the RM chose one.
      let rmId = (canAssignAnyRm ? body.rmId : undefined) ?? session.userId;
      if (body.familyId && canAssignAnyRm && !body.rmId) rmId = (await familyHeadRmId(tx, body.familyId)) ?? rmId;

      // A minor's guardian as a client: the one picked, else the client whose
      // PAN is the guardian PAN. The minor then carries the guardian's risk
      // profile (a database rule, migration 0234).
      let guardianInvestorId: string | null = null;
      if (body.investorCategory === "minor") {
        if (body.guardianInvestorId) {
          const ok = (await tx.execute(sql`
            SELECT 1 FROM investors WHERE id = ${body.guardianInvestorId}::uuid
              AND tenant_id = ${session.tenantId}::uuid AND deleted_at IS NULL`)).rows.length;
          if (ok) guardianInvestorId = body.guardianInvestorId;
        } else {
          const gp = String(body.typeDetails?.guardian?.pan ?? "").trim().toUpperCase();
          if (gp) {
            const g = (await tx.execute(sql`
              SELECT id FROM investors WHERE tenant_id = ${session.tenantId}::uuid AND pan = ${gp}
                AND deleted_at IS NULL AND merged_into_id IS NULL
              ORDER BY dedup_pan DESC LIMIT 1`)).rows[0] as { id: string } | undefined;
            guardianInvestorId = g?.id ?? null;
          }
        }
      }

      // A sole proprietorship and its owner are two clients on one PAN: the
      // business's record never holds the PAN slot, the owner's does.
      const business = isBusinessType(body.investorCategory);
      if (!business && storedPan) {
        await tx.execute(sql`
          UPDATE investors SET dedup_pan = false
           WHERE tenant_id = ${session.tenantId}::uuid AND pan = ${storedPan} AND dedup_pan
             AND investor_category = ${BUSINESS_TYPE}`);
      }

      const inserted = await tx
        .insert(investors)
        .values({
          id,
          tenantId: session.tenantId,
          branchId: session.branchId,
          name: body.name,
          // PAN is optional in the database (migration 0129) though the Drizzle type says NOT NULL.
          pan: storedPan,
          dedupPan: !business && storedPan != null,
          email: body.email || null,
          phone: body.phone || null,
          whatsappPhone: body.whatsappPhone || null,
          dob: body.dob || null,
          gender: body.gender ?? null,
          occupation: body.occupation || null,
          incomeRange: body.incomeRange || null,
          employerName: body.employerName || null,
          segmentTag: body.segmentTag,
          investorCategory: body.investorCategory,
          clientCategory,
          // Nominees — store the array + mirror the first into legacy columns.
          // Only an individual can nominate (lib/investors/client-types.ts).
          nominees: canNominate(body.investorCategory) ? body.nominees ?? [] : [],
          typeDetails: cleanTypeDetails(body.investorCategory, body.typeDetails),
          isMinor: body.investorCategory === "minor",
          guardianInvestorId,
          referrals: body.referrals ?? [],
          nomineeName: (canNominate(body.investorCategory) && body.nominees?.[0]?.name) || null,
          nomineeRelation: (canNominate(body.investorCategory) && body.nominees?.[0]?.relation) || null,
          nomineeDob: (canNominate(body.investorCategory) && body.nominees?.[0]?.dob) || null,
          rmId,
          familyId: body.familyId ?? null,
          address: body.address,
          notes: body.notes,
          bseUccCode: body.bseUccCode || null,
          nseCanCode: body.nseCanCode || null,
          uccCodes: cleanUccCodes(body.uccCodes),
          // KYC / compliance
          kycStatus: body.kycStatus ?? "pending",
          taxStatus: body.taxStatus || null,
          residencyStatus: body.residencyStatus ?? null,
          aadhaarLast4: body.aadhaarLast4 || null,
          // Personal
          maritalStatus: body.maritalStatus || null,
          modeOfHolding: singleHoldingOnly(body.investorCategory) ? "Single" : body.modeOfHolding || null,
          anniversaryDate: body.anniversaryDate || null,
          dateOfDemise: body.dateOfDemise || null,
          birthPlace: body.birthPlace || null,
          motherName: body.motherName || null,
          mobileRelation: body.mobileRelation || null,
          emailRelation: body.emailRelation || null,
          referralClientName: body.referralClientName || null,
          familyOwnerName: body.familyOwnerName || null,
          householdType: body.householdType || null,
          // Second / joint holder
          secondHolderFirstName: body.secondHolderFirstName || null,
          secondHolderLastName: body.secondHolderLastName || null,
          secondHolderOccupation: body.secondHolderOccupation || null,
          secondHolderCompanyName: body.secondHolderCompanyName || null,
          secondHolderBirthPlace: body.secondHolderBirthPlace || null,
          secondHolderMotherName: body.secondHolderMotherName || null,
          secondHolderMaritalStatus: body.secondHolderMaritalStatus || null,
          // Relationship / review
          reviewFrequency: body.reviewFrequency ?? null,
          lastReviewAt: body.lastReviewAt ? new Date(body.lastReviewAt) : null,
          // A cadence with no next date typed: one cadence after the last
          // review, else onboarding, else today — as the client page derives it.
          nextReviewAt: body.nextReviewAt
            ? new Date(body.nextReviewAt)
            : computeNextReview(
                body.lastReviewAt ? new Date(body.lastReviewAt) : body.onboardedAt ? new Date(body.onboardedAt) : new Date(),
                body.reviewFrequency ?? null,
                null,
              ),
          onboardedAt: body.onboardedAt ? new Date(body.onboardedAt) : new Date(),
          customFields: Object.keys(customFields).length ? customFields : null,
          status: "active",
          // Deterministic initial health from the captured fields.
          ...healthFields({
            status: "active",
            kycStatus: "pending",
            riskProfile: null,
            riskProfileSignedAt: null,
          }),
        } as any)
        .returning();

      // Clients picked under Referrals are referred BY this new client.
      if (body.referrals?.length) await syncReferralLinks(tx, session, { id, name: body.name }, [], body.referrals);

      // Emit outbox event so subscribed workflows can react
      await tx.insert(eventsOutbox).values({
        tenantId: session.tenantId,
        kind: "investor.created",
        entityType: "investor",
        entityId: id,
        after: inserted[0] as any,
        meta: { userId: session.userId } as any,
      } as any);

      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "investor.create",
        entityType: "investor",
        entityId: id,
        after: { name: body.name, pan: storedPan, segmentTag: body.segmentTag },
        ...clientMeta,
      });

      // Created straight into a family: the head's address and the family's
      // review frequency are the member's (lib/families/shared-details.ts), as
      // when a client is mapped into a family.
      if (body.familyId) {
        const adopted = ownFamilyDetails
          ? await ensureFamilyReviewFrequency(tx, session.tenantId, body.familyId)
          : false;
        await applyFamilySharedDetails(tx, {
          tenantId: session.tenantId, familyId: body.familyId, onlyInvestorIds: adopted ? undefined : [id], joinedInvestorIds: [id],
          actorUserId: session.userId, reason: "mapped_to_family", clientMeta,
        });
      }

      // A Group Code entered on the form: the new client joins that family.
      if (groupCodes) {
        const def = cfDefs.find((d) => d.type === "family" && typeof customFields[d.key] === "string");
        if (def) {
          await mapClientByGroupCode(tx, session, {
            investorId: id, value: customFields[def.key] as string, clientMeta, ownFamilyDetails,
            keepRm: !canAssignAnyRm || !!body.rmId,
          });
        }
      }

      // A client entered with a date of demise starts Inactive.
      if (body.dateOfDemise) {
        await applyDemise(tx, { tenantId: session.tenantId, investorId: id, actorUserId: session.userId, day: body.dateOfDemise.slice(0, 10) });
      }

      // Register each nominee's PAN file as a client document.
      if (canNominate(body.investorCategory)) await registerNomineePanDocs(tx, session.tenantId, id, body.nominees, session.userId, identityNominees);

      // Risk profile chosen on the form → create a risk_profile_responses record
      // + cache it on the investor row (no-op if not provided).
      if (body.riskProfile) {
        await applyRiskCategory({
          tx,
          tenantId: session.tenantId,
          investorId: id,
          category: body.riskProfile,
          currentCategory: null,
          createdById: session.userId,
          signedByName: body.name,
        });
      }
    });

    // Automatic categories: grade the new client (or their family's head) now.
    try {
      await withTenant(session.tenantId, (tx) => applyCategoryRules(tx, session.tenantId, { investorIds: [id] }));
    } catch (err) {
      console.error("[investors] category grading failed:", (err as Error)?.message);
    }
    return NextResponse.json({ id }, { status: 201 });
  } catch (err: any) {
    if (isUniqueViolation(err, "investors_tenant_pan_unique")) {
      return NextResponse.json({ error: "investor with this PAN already exists" }, { status: 409 });
    }
    return handleApiError(err);
  }
}
