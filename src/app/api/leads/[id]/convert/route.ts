import { readTags } from "@/lib/tags/core";
import { tagUnionSql } from "@/lib/tags/server";
import { handleApiError, isUniqueViolation } from "@/lib/api/error-handler";
/**
 * POST /api/leads/[id]/convert
 * Body: { pan, segmentTag?, investorCategory?, rmId?, notes? }
 *
 * Converts a qualified lead into an investor:
 *   1. Creates an investor record using lead's name/email/phone/city + PAN supplied
 *   2. Stamps lead.stage = 'converted', converted_at = now(), converted_investor_id = new id
 *   3. Emits 'lead.converted' + 'investor.created' outbox events so subscribed
 *      workflows (welcome onboarding, first-investment plays) fire automatically.
 *
 * A minor may have no PAN. One they do have is stored as `MINOR:<PAN>`, the way
 * Add client and the registrar import file a minor; a PAN another client holds
 * (usually the guardian's) is refused.
 *
 * Returns { investorId } so the UI can redirect.
 */

import { NextRequest, NextResponse } from "next/server";
import { v4 as uuid } from "uuid";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { referrerFromLead } from "@/lib/investors/referred-by";
import { requireSession } from "@/lib/auth/session";
import { assertActiveLicense, assertInvestorQuota } from "@/lib/auth/license";
import { carryOptOut } from "@/lib/leads/do-not-contact";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { autoAdvance } from "@/lib/blueprints/auto-advance";
import { leadFlowOf } from "@/lib/blueprints/wcfw-flow-server";
import { applyLeadOnboarding } from "@/lib/leads/onboarding-details";
import { loadEditableLead } from "@/lib/leads/access";
import { isInsuranceLead } from "@/lib/insurance/leads/core";
import { carryNotesAndTasks } from "@/lib/insurance/leads/service";
import { loadViewableInvestor } from "@/lib/investors/access";
import { transitionTo } from "@/lib/blueprints/engine";
import { normalizePan } from "@/lib/leads/normalize";
import { mapKycFieldsToInvestorUpdate } from "@/lib/onboarding/kyc-fields";
import { shortenKycNumbers } from "@/lib/onboarding/short-numbers";
import { CLIENT_TYPE_KEYS } from "@/lib/investors/client-types";
import { isBusinessType } from "@/lib/investors/business-record";
import {
  leads,
  investors,
  users,
  eventsOutbox,
  riskProfileResponses,
  proposals,
  complianceDocuments,
  communications,
} from "@/db/schema";

export const dynamic = "force-dynamic";

const Body = z.object({
  // PAN is OPTIONAL — it's often captured after KYC docs are received. If
  // provided it must be a valid PAN; blank/omitted converts the lead PAN-less
  // (the owner fills it in later from the client master).
  pan: z
    .string()
    .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "PAN must look like ABCDE1234F")
    .optional()
    .or(z.literal("")),
  segmentTag: z.enum(["HNI", "Affluent", "Retail", "NRI", "Corporate"]).default("Retail"),
  investorCategory: z.enum(CLIENT_TYPE_KEYS).default("individual"),
  rmId: z.string().uuid().optional(),
  notes: z.string().optional(),
  /** An insurance lead (lib/insurance/leads): the client this person already is, and the name the new client takes. */
  linkInvestorId: z.string().uuid().optional(),
  clientName: z.string().trim().min(2).max(200).optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: leadId } = await params;
  try {
    const session = await requireSession();
    await assertActiveLicense(session.tenantId, session.roles);
    const clientMeta = clientMetaFromHeaders(req.headers);
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) {
      return NextResponse.json({ error: "invalid body", issues: parse.error.issues }, { status: 400 });
    }
    const body = parse.data;
    // Converting a lead creates a new investor — count it against the plan cap.
    if (!body.linkInvestorId) await assertInvestorQuota(session.tenantId, session.roles, 1);

    let investorId = uuid();

    const result = await withTenant(session.tenantId, async (tx) => {
      const lead = await loadEditableLead(tx, session, leadId);
      if (lead.convertedInvestorId) {
        // Idempotent — return the existing investor
        return { investorId: lead.convertedInvestorId, alreadyConverted: true };
      }

      // If an explicit RM was chosen, it must be a user in this firm — otherwise
      // the new client would be owned by an out-of-tenant uuid.
      if (body.rmId) {
        const [u] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, body.rmId), eq(users.tenantId, session.tenantId)))
          .limit(1);
        if (!u) return { badRm: true as const };
      }

      // null when no PAN supplied — the DB column is nullable (migration 0129).
      // A PAN typed now wins; else the one already on the lead (2026-12-10).
      const pan = body.pan && body.pan.trim() ? normalizePan(body.pan) : normalizePan(lead.pan);
      const minor = body.investorCategory === "minor";
      /** Whether a client already holds this PAN as their own — then it is not the child's. */
      const heldByAnother = async (p: string) =>
        (await tx.execute(sql`SELECT 1 FROM investors WHERE tenant_id = ${session.tenantId}::uuid AND pan = ${p} LIMIT 1`)).rows.length > 0;
      if (minor && pan && (await heldByAnother(pan))) return { guardianPan: true as const };

      const insurance = isInsuranceLead(lead);
      // A lead opened for a client goes back to that client unless a new one was asked for.
      const linkId = body.linkInvestorId ?? (insurance && !body.clientName ? lead.clientInvestorId : null);
      if (linkId) {
        const known = insurance ? await loadViewableInvestor(tx, session, linkId) : null;
        if (!known || known.mergedIntoId) return { badLink: true as const };
      }
      const clientName = insurance ? body.clientName ?? lead.name : lead.name;

      // We Care's journey wins a lead after its first transaction, so the
      // registrar's feed has often made the client already: link the lead to
      // it — never a twin, never "this PAN already exists" (lib/blueprints/wcfw-flow).
      const linkTo = linkId ?? (
        pan && !minor && (await leadFlowOf(tx, session.tenantId)) === "wcfw"
          ? ((
              await tx.execute(sql`
                SELECT id FROM investors
                 WHERE tenant_id = ${session.tenantId}::uuid AND pan = ${pan}
                   AND deleted_at IS NULL AND merged_into_id IS NULL
                 ORDER BY dedup_pan DESC, created_at
                 LIMIT 1`)
            ).rows[0] as { id?: string } | undefined)?.id ?? null
          : null);
      if (linkTo) {
        investorId = linkTo;
        // Fill what the registrar left blank; the client's own details stay.
        await tx.execute(sql`
          UPDATE investors SET
            email = COALESCE(email, ${lead.email ?? null}),
            phone = COALESCE(phone, ${lead.phone ?? null}),
            whatsapp_phone = COALESCE(whatsapp_phone, ${lead.phone ?? null}),
            tags = ${tagUnionSql(sql`investors.tags`, sql`${JSON.stringify(readTags(lead.tags))}::jsonb`)},
            updated_at = now()
          WHERE id = ${linkTo}::uuid AND tenant_id = ${session.tenantId}::uuid`);
      }

      // Create investor (or read the one linked above)
      const inserted = linkTo
        ? await tx.select().from(investors).where(eq(investors.id, linkTo)).limit(1)
        : await tx
        .insert(investors)
        .values({
          id: investorId,
          tenantId: session.tenantId,
          branchId: lead.branchId ?? session.branchId,
          name: clientName,
          // Whose company it is stays on the client; when the company IS the client, the person met is in the notes.
          ...(insurance && lead.companyName && lead.companyName !== clientName ? { employerName: lead.companyName } : {}),
          pan: minor && pan ? `MINOR:${pan}` : pan,
          ...(minor ? { isMinor: true, modeOfHolding: "Single" } : {}),
          email: lead.email,
          phone: lead.phone,
          whatsappPhone: lead.phone,
          address: lead.city ? ({ city: lead.city, country: "India" } as any) : null,
          segmentTag: body.segmentTag,
          investorCategory: body.investorCategory,
          // A sole proprietorship sits beside its owner on one PAN.
          ...(isBusinessType(body.investorCategory) ? { dedupPan: false } : {}),
          // Carry the referral forward: the new client's "Referred By" is
          // whoever the lead named, linked when that is a client.
          ...(await referrerFromLead(tx, session.tenantId, lead)),
          rmId: body.rmId ?? lead.ownerId ?? session.userId,
          status: "active",
          onboardedAt: new Date(),
          // The person was spoken to as a lead: that is their last contact, or
          // the new client reads "No contact recorded" the day they were met.
          lastContactAt: lead.lastContactAt ?? null,
          notes: [insurance && clientName !== lead.name ? `Contact person: ${lead.name}` : null, body.notes ?? lead.notes].filter(Boolean).join("\n") || null,
          tags: readTags(lead.tags),
          kycStatus: "pending",
        } as any)
        .returning();

      // Stamp lead
      await tx
        .update(leads)
        .set({
          stage: "converted",
          stageChangedAt: new Date(),
          ...(pan ? { pan } : {}),
          ...(insurance ? { lostReason: null, lostAt: null } : {}),
          convertedInvestorId: investorId,
          convertedAt: new Date(),
          updatedAt: new Date(),
        } as any)
        .where(eq(leads.id, leadId));

      // ─── DATA CARRYOVER ──────────────────────────────────────────────
      // Per the spec: no data should be lost on conversion. We re-point
      // every related record from the lead onto the new investor.
      //
      // CRITICAL: the whole carryover runs inside a SAVEPOINT (nested tx) so
      // a DB-level error in any single step — a column/table mismatch, a
      // constraint, a statement timeout — rolls back ONLY the carryover, not
      // the parent transaction. Without this isolation, a thrown SQL error
      // here would abort the entire Postgres tx, the investor INSERT would
      // never commit, and the API would return a bare "internal" 500 with no
      // client created. The client being created is far more important than a
      // perfect carryover; a partial-carryover failure is logged, not fatal.
      if (lead.doNotContact) await carryOptOut(tx, session.tenantId, investorId);
      try {
        await tx.transaction(async (sp) => {
          // 1. Risk profile responses — the lead's responses used `lead_id` in
          //    `investor_id` polymorphically (see /api/public/risk-profile/submit).
          //    Repoint to the actual investor so investor.riskProfile lines up.
          const carriedRpr = await sp.execute(sql`
            UPDATE risk_profile_responses
               SET investor_id = ${investorId}::uuid,
                   updated_at = now()
             WHERE tenant_id = ${session.tenantId}::uuid
               AND investor_id = ${leadId}::uuid
            RETURNING id, final_category, total_score, signed_at
          `);
          const latestRisk = (carriedRpr.rows as any[])[0];
          if (latestRisk) {
            // signed_at comes back as a string from raw sp.execute (Postgres
            // formatted timestamp). Drizzle's update on a timestamp column
            // calls value.toISOString() — so we MUST hand it a real Date.
            const signedAt = latestRisk.signed_at ? new Date(latestRisk.signed_at) : null;
            await sp
              .update(investors)
              .set({
                riskProfile: latestRisk.final_category as any,
                riskProfileScore: Number(latestRisk.total_score),
                riskProfileSignedAt: signedAt,
                updatedAt: new Date(),
              } as any)
              .where(eq(investors.id, investorId));
          }

          // 2. Proposals — re-point lead-bound proposals to carry the investor
          await sp
            .update(proposals)
            .set({ investorId, recipientType: "investor" as any, updatedAt: new Date() } as any)
            .where(eq(proposals.leadId, leadId));

          // 3. Compliance documents (KYC uploads) — were saved with
          //    related_entity_type='lead' + related_entity_id=leadId. Move them.
          await sp.execute(sql`
            UPDATE compliance_documents
               SET related_entity_type = 'investor',
                   related_entity_id = ${investorId}::uuid,
                   updated_at = now()
             WHERE tenant_id = ${session.tenantId}::uuid
               AND related_entity_type = 'lead'
               AND related_entity_id = ${leadId}::uuid
          `);

          // 4. Communications — set investor_id on lead-bound rows so the
          //    investor's timeline picks them up.
          await sp
            .update(communications)
            .set({ investorId, updatedAt: new Date() } as any)
            .where(eq(communications.leadId, leadId));

          // 5. Meetings (review_meetings) — repoint lead → investor.
          await sp.execute(sql`
            UPDATE review_meetings
               SET investor_id = ${investorId}::uuid,
                   lead_id = NULL,
                   updated_at = now()
             WHERE tenant_id = ${session.tenantId}::uuid
               AND lead_id = ${leadId}::uuid
          `);

          // 6. Open share_tokens (proposal approval, doc collection, risk
          //    profile) pointing at the lead → repoint so links keep working.
          await sp.execute(sql`
            UPDATE share_tokens
               SET subject_type = 'investor',
                   subject_id = ${investorId}::uuid,
                   updated_at = now()
             WHERE tenant_id = ${session.tenantId}::uuid
               AND subject_type = 'lead'
               AND subject_id = ${leadId}::uuid
               AND used_at IS NULL
          `);

          // 6b. Its tasks: still the lead's, and now on the client's page too.
          //     (An insurance lead's move over whole, below.)
          if (!insurance) await sp.execute(sql`
            UPDATE tasks SET related_investor_id = ${investorId}::uuid,
                   related_lead_id = COALESCE(related_lead_id, ${leadId}::uuid), updated_at = now()
             WHERE tenant_id = ${session.tenantId}::uuid AND deleted_at IS NULL AND related_investor_id IS NULL
               AND (related_lead_id = ${leadId}::uuid OR (subject_type = 'lead' AND subject_id = ${leadId}::uuid))
          `);

          // 7. KYC data the client filled via the public onboarding link while
          //    still a lead → apply it to the new investor's client master.
          const kyc = (lead as any).kycData as Record<string, string> | null;
          // A client linked above keeps the registrar's details.
          if (!linkTo && kyc && Object.keys(kyc).length > 0) {
            const base = inserted[0] as any;
            const upd = mapKycFieldsToInvestorUpdate(kyc, {
              pan: base?.pan,
              email: base?.email,
              phone: base?.phone,
              whatsappPhone: base?.whatsappPhone,
              address: base?.address,
              bankAccounts: base?.bankAccounts,
              nominees: base?.nominees,
            });
            // A minor's PAN from the onboarding form follows the same rule as a typed one.
            if (minor && upd.pan) {
              const held = await sp.execute(sql`SELECT 1 FROM investors WHERE tenant_id = ${session.tenantId}::uuid AND pan = ${upd.pan} LIMIT 1`);
              if (held.rows.length) delete upd.pan;
              else upd.pan = `MINOR:${upd.pan}`;
            }
            await sp
              .update(investors)
              .set({ ...upd, kycData: shortenKycNumbers(kyc), updatedAt: new Date() } as any)
              .where(eq(investors.id, investorId));
          }
        });
      } catch (carryErr) {
        console.warn(
          `[lead.convert] carryover failed for lead ${leadId} → investor ${investorId} (client still created):`,
          (carryErr as Error)?.message
        );
      }

      // Outbox events — let subscribed workflows kick in.
      // `inserted[0]` contains Date objects from Drizzle's returning(); we
      // round-trip through JSON.stringify so the JSONB column gets plain
      // ISO-string dates instead of native Date instances (which trip
      // Drizzle's value formatter inside jsonb: "value.toISOString is not
      // a function" on the next downstream consumer).
      // KYC, IIN / CAN and mandate recorded while it was a lead (We Care's
      // journey) — onto the client. Own savepoint: never fails the conversion.
      try {
        await tx.transaction(async (sp) => {
          await applyLeadOnboarding(sp as unknown as Tx, session.tenantId, leadId, investorId);
        });
      } catch (e) {
        console.warn(`[lead.convert] onboarding details not carried for lead ${leadId}:`, (e as Error)?.message);
      }

      const investorSnapshot = JSON.parse(JSON.stringify(inserted[0] ?? {}));
      await tx.insert(eventsOutbox).values([
        {
          tenantId: session.tenantId,
          kind: "lead.converted",
          entityType: "lead",
          entityId: leadId,
          after: { investorId } as any,
          meta: { userId: session.userId } as any,
        },
        // A client linked to (not created) is not a new investor.
        ...(linkTo ? [] : [
        {
          tenantId: session.tenantId,
          kind: "investor.created",
          entityType: "investor",
          entityId: investorId,
          after: investorSnapshot as any,
          meta: { userId: session.userId, source: "lead_conversion", leadId } as any,
        },
        ]),
      ] as any);

      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "lead.convert",
        entityType: "lead",
        entityId: leadId,
        after: { investorId, leadName: lead.name, ...(linkTo ? { linkedExistingClient: true } : {}) },
        ...clientMeta,
      });

      // Automatic tasks are disabled by firm preference. Keep referral context
      // in the conversion result; the RM may create a follow-up explicitly.
      const referralFollowUp = lead.referredByInvestorId
        ? { status: "disabled" as const, reason: "Automatic task creation is disabled", investorId: lead.referredByInvestorId }
        : null;
      if (insurance) {
        // No onboarding steps after this: the client is ready for a quotation or a policy.
        await carryNotesAndTasks(tx, session.tenantId, lead, investorId, session.userId);
        await transitionTo(tx, session.tenantId, leadId, "won_lead", {
          actorUserId: session.userId, actorRoles: session.roles ?? [], remarks: "Converted to client.", systemBypass: true, ...clientMeta,
        });
        return { investorId, alreadyConverted: false, referralFollowUp, linkedExisting: !!linkTo };
      }
      // Push the shared blueprint instance into the client phase so the
      // freshly-converted client appears in the right column of the
      // Clients Kanban (Request Documents) — instead of being stuck at
      // won_lead, which is a lead-phase stage with no representation in
      // the client kanban (cards would fall back to the Active Client
      // column and refuse to advance forward).
      await autoAdvance(tx, session.tenantId, leadId, "client.converted", {
        remarks: "Lead converted to client — entering onboarding phase.",
      });

      return { investorId, alreadyConverted: false, referralFollowUp, linkedExisting: !!linkTo };
    });

    if ("guardianPan" in result) {
      return NextResponse.json(
        { error: "This PAN already belongs to a client. For a minor enter only their own PAN, or leave it blank." },
        { status: 409 },
      );
    }
    if ("badLink" in result) {
      return NextResponse.json({ error: "Choose a client from your own list." }, { status: 400 });
    }
    if ("badRm" in result) {
      return NextResponse.json({ error: "selected RM is not a user in this firm" }, { status: 400 });
    }
    return NextResponse.json(result, { status: 201 });
  } catch (err: any) {
    if (isUniqueViolation(err, "investors_tenant_pan_unique")) {
      return NextResponse.json(
        { error: "An investor with this PAN already exists — use the existing record." },
        { status: 409 }
      );
    }
    return handleApiError(err);
  }
}

