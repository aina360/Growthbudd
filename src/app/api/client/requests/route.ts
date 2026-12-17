/**
 * POST /api/client/requests — the client raises a service request (statement,
 * nominee / bank / KYC change, complaint …). One way a ticket starts
 * (lib/service-requests/open.ts); the RM is told. A complaint goes to the
 * compliance officer, else the owner, as on the website form.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { serviceRequests } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { enforce } from "@/lib/rate-limit";
import { openServiceRequest } from "@/lib/service-requests/open";
import { createNotification } from "@/lib/notifications/create";
import { clientForApi } from "@/lib/client-portal/guard";
import { complaintHandler } from "@/lib/complaints/web-form";

export const dynamic = "force-dynamic";

const OPEN_STATUSES: Array<(typeof serviceRequests.$inferSelect)["status"]> = ["open", "in_progress", "waiting_customer", "escalated"];

const Body = z.object({
  type: z.enum(["statement_request", "capital_gain_report", "nominee_update", "bank_update", "kyc_update", "contact_update", "complaint", "other"]),
  subject: z.string().trim().min(3).max(160),
  description: z.string().trim().max(2000).optional(),
});

export async function POST(req: NextRequest) {
  const limited = enforce(req, "client.requests", { limit: 10, windowSec: 3600 });
  if (limited) return limited;
  const g = await clientForApi();
  if ("res" in g) return g.res;
  const { s } = g;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Please choose a type and write a short subject." }, { status: 400 });
  const body = parsed.data;
  const investorId = s.viewing.id;

  const out = await withTenant(s.tenantId, async (tx) => {
    const inv = (await tx.execute(sql`SELECT name, rm_id FROM investors WHERE id = ${investorId}::uuid`)).rows[0] as { name: string; rm_id: string | null } | undefined;
    if (!inv) return { status: 404 as const };
    const [open] = await tx.select({ n: sql<number>`count(*)::int` }).from(serviceRequests).where(and(
      eq(serviceRequests.investorId, investorId),
      inArray(serviceRequests.status, OPEN_STATUSES),
    ));
    if ((open?.n ?? 0) >= 5) return { status: 429 as const };
    let assignee = inv.rm_id;
    if (body.type === "complaint") {
      assignee = (await complaintHandler(tx, s.tenantId))?.id ?? inv.rm_id;
    }
    const sr = await openServiceRequest(tx, {
      tenantId: s.tenantId,
      type: body.type === "contact_update" ? "mobile_update" : body.type,
      channel: "form",
      subject: body.subject,
      description: body.description ?? null,
      investorId,
      assignedToUserId: assignee ?? null,
      createdBy: { by: "client_portal", note: `Raised by ${s.name} from their client login.` },
      eventMeta: { source: "client_login", investorId, signedIn: s.investorId },
    });
    if (assignee) {
      await createNotification(tx, {
        tenantId: s.tenantId, userId: assignee, kind: "service_request.portal",
        title: body.type === "complaint" ? "A client raised a complaint" : "New request from a client",
        body: `${sr.ticketNo} · ${inv.name} · ${body.subject}`, linkUrl: `/dashboard/service-requests/${sr.id}`,
        severity: body.type === "complaint" ? "warning" : "info",
      });
    }
    await recordAudit(tx, {
      tenantId: s.tenantId, actorType: "system", action: "service_request.client_login_create",
      entityType: "service_request", entityId: sr.id, after: { ticketNo: sr.ticketNo, type: body.type, investorId },
    });
    return { status: 201 as const, ticketNo: sr.ticketNo };
  });
  if (out.status === 404) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (out.status === 429) return NextResponse.json({ error: "You have five open requests. Please wait for one to close first." }, { status: 429 });
  return NextResponse.json({ ticketNo: out.ticketNo }, { status: 201 });
}
