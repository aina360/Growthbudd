import { handleApiError } from "@/lib/api/error-handler";
/**
 * Service requests / complaint register.
 *   GET  /api/service-requests
 *   POST /api/service-requests
 *
 * Complaints are routed through the SEBI-format register. The internal clocks are
 * computed from the type: complaints = 30 days max, KYC updates = 7 days, etc.
 */

import { NextRequest, NextResponse } from "next/server";
import { desc, getTableColumns, sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { serviceRequests } from "@/db/schema";
import { openServiceRequest } from "@/lib/service-requests/open";
import { notFeedbackSql, serviceRequestScopeSql, srClientVisibleSql } from "@/lib/service-requests/access";
import { loadViewableInvestor } from "@/lib/investors/access";
import { familyById } from "@/lib/families/lookup";
import { serviceRequestForFamilyEnabled } from "@/lib/service-requests/for-family";

export const dynamic = "force-dynamic";

// The internal clocks, the ticket number, the event and the acknowledgement live in
// lib/service-requests/open.ts — shared with the public complaint form.

const CreateBody = z.object({
  investorId: z.string().uuid().optional(),
  /** Firms with serviceRequestForFamily: raised for a household. No memberIds = the whole family. */
  familyId: z.string().uuid().optional(),
  memberIds: z.array(z.string().uuid()).min(1).max(30).optional(),
  assignedToUserId: z.string().uuid().optional(),
  type: z.enum([
    // Spec-canonical (13)
    "nominee_update",
    "bank_update",
    "mobile_update",
    "email_update",
    "kyc_update",
    "minor_to_major",
    "capital_gain_report",
    "statement_request",
    "redemption_request",
    "switch_request",
    "transmission_case",
    "folio_correction",
    "other",
    // Legacy
    "complaint",
    "redemption_help",
    "switch_help",
    "transaction_query",
  ]),
  channel: z.enum(["whatsapp", "email", "phone", "in_person", "form"]).optional(),
  subject: z.string().min(2).max(300),
  description: z.string().optional(),
  priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
  sebiCategory: z.string().optional(),
  sebiSubCategory: z.string().optional(),
  complaintSource: z.string().optional(),
  scoresRefNo: z.string().max(80).optional(),
  remarks: z.string().optional(),
  /** When the request reached the firm (ISO instant). Blank = now. */
  receivedAt: z.string().datetime({ offset: true }).optional(),
});

export async function GET() {
  try {
    const session = await requireSession();
    const rows = await withTenant(session.tenantId, async (tx) => {
      // Only the tickets this viewer may see (lib/service-requests/access.ts).
      const scope = await serviceRequestScopeSql(tx, session, "service_requests");
      // The client's name, only where the viewer may see that client (the web list's rule).
      const visible = await srClientVisibleSql(tx, session, "service_requests");
      return tx.select({
        ...getTableColumns(serviceRequests),
        investorName: sql<string | null>`CASE WHEN ${visible} THEN (SELECT i.name FROM investors i WHERE i.id = service_requests.investor_id AND i.tenant_id = ${session.tenantId}::uuid) END`,
      }).from(serviceRequests).where(sql`${scope} AND ${notFeedbackSql("service_requests")}`).orderBy(desc(serviceRequests.createdAt));
    });
    return NextResponse.json({ serviceRequests: rows });
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "service_request.manage", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const parse = CreateBody.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body", issues: parse.error.issues }, { status: 400 });
    const body = parse.data;
    // A request cannot have been received in the future (a few minutes of clock drift allowed).
    if (body.receivedAt && new Date(body.receivedAt).getTime() > Date.now() + 5 * 60_000) {
      return NextResponse.json({ error: "The received date and time cannot be in the future." }, { status: 400 });
    }

    if (body.familyId && !(await serviceRequestForFamilyEnabled(session))) {
      return NextResponse.json({ error: "Requests for a family are not switched on for this firm." }, { status: 400 });
    }

    const ids = await withTenant(session.tenantId, async (tx) => {
      const common = {
        tenantId: session.tenantId,
        type: body.type,
        subject: body.subject,
        description: body.description,
        priority: body.priority,
        channel: body.channel,
        assignedToUserId: body.assignedToUserId ?? session.userId,
        sebiCategory: body.sebiCategory,
        sebiSubCategory: body.sebiSubCategory,
        complaintSource: body.complaintSource,
        scoresRefNo: body.scoresRefNo,
        receivedAt: body.receivedAt ? new Date(body.receivedAt) : null,
      };

      // A household: one request for each person (the whole family, or the ones
      // picked), so it stands on every client's own profile. Only people the
      // caller may open are ever used.
      if (body.familyId) {
        const family = await familyById(tx, session, body.familyId);
        if (!family) throw Object.assign(new Error("family not found"), { status: 404 });
        const wanted = body.memberIds ? new Set(body.memberIds) : null;
        const people = family.members.filter((m) => !wanted || wanted.has(m.id));
        if (!people.length || (wanted && people.length !== wanted.size)) {
          throw Object.assign(new Error("One of the people chosen is not in this family, or you cannot open their record."), { status: 400 });
        }
        const names = people.map((m) => m.name).join(", ");
        const made: string[] = [];
        for (const m of people) {
          const r = await openServiceRequest(tx, {
            ...common,
            investorId: m.id,
            remarks: [body.remarks, `Raised for the ${family.name}: ${people.length === family.members.length ? "whole family" : "chosen members"} (${names}).`]
              .filter(Boolean).join("\n"),
            createdBy: { by: session.userId, note: `Created by ${session.name} for the ${family.name}` },
            eventMeta: { userId: session.userId, familyId: family.id },
            // One acknowledgement for the family, not one per person.
            acknowledge: made.length === 0,
          });
          made.push(r.id);
        }
        return made;
      }

      // A ticket may only be raised for a client the caller can see.
      if (body.investorId && !(await loadViewableInvestor(tx, session, body.investorId))) {
        throw Object.assign(new Error("client not found"), { status: 404 });
      }
      const r = await openServiceRequest(tx, {
        ...common,
        investorId: body.investorId ?? null,
        remarks: body.remarks,
        createdBy: { by: session.userId, note: `Created by ${session.name}` },
        eventMeta: { userId: session.userId },
      });
      return [r.id];
    });

    return NextResponse.json({ id: ids[0], ids }, { status: 201 });
  } catch (err: any) {
    return handleApiError(err);
  }
}
