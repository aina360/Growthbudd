/**
 * GET /api/proposals/:id/task-lines — the proposal as the rows of a task's
 * request table (lib/proposals/task-lines), for "Assign task": the New task
 * form opens with the client, the schemes, folios, amounts and family members
 * filled, and only the assignee is left to pick.
 */

import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { loadViewableProposal } from "@/lib/proposals/access";
import { loadProposalPeople } from "@/lib/proposals/members";
import { snapshotFor } from "@/lib/proposals/members-core";
import { proposalTaskRows } from "@/lib/proposals/task-lines";
import { formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "proposal.view", session.permissions);
    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const out = await withTenant(session.tenantId, async (tx) => {
      const p = await loadViewableProposal(tx, session, id);
      if (!p) return null;
      const products = (p.products ?? []) as any[];
      const people = await loadProposalPeople(tx, p.tenantId, { investorId: p.investorId, familyId: p.familyId ?? null, leadId: p.leadId }, products);
      // A lead's proposal: the client they became.
      let clientId = people.main?.kind === "investor" ? people.main.subjectId : null;
      if (p.leadId && !p.investorId) {
        const [l] = (await tx.execute(sql`SELECT converted_investor_id AS id FROM leads WHERE id = ${p.leadId}::uuid AND tenant_id = ${p.tenantId}::uuid`)).rows as Array<{ id: string | null }>;
        clientId = l?.id ?? null;
      }
      if (!clientId) return { error: "This lead is not a client yet. Convert them first, then assign the task." };
      const [c] = (await tx.execute(sql`SELECT name FROM investors WHERE id = ${clientId}::uuid AND tenant_id = ${p.tenantId}::uuid`)).rows as Array<{ name: string }>;
      const accepted = Array.isArray(p.acceptedItems) ? (p.acceptedItems as number[]) : null;
      const rows = proposalTaskRows(products, {
        clientId,
        acceptedItems: accepted,
        heldOf: (who) => (who === clientId ? people.main : snapshotFor({ memberId: who }, people))?.holdings?.schemes ?? [],
      });
      const ref = `Proposal ${p.proposalNumber}${(p.version ?? 1) > 1 ? ` (version ${p.version})` : ""}`;
      return {
        proposalId: p.id,
        clientId,
        clientName: c?.name ?? String(p.recipientName ?? ""),
        description: [
          p.acceptedAt ? `${ref}, accepted on ${formatDate(p.acceptedAt)}.` : `${ref}.`,
          rows.other.length ? `Also in the proposal: ${rows.other.join("; ")}.` : null,
        ].filter(Boolean).join("\n"),
        financial: rows.financial,
        insurance: rows.insurance,
      };
    });
    if (!out) return NextResponse.json({ error: "not found" }, { status: 404 });
    if ("error" in out) return NextResponse.json(out, { status: 409 });
    return NextResponse.json(out);
  } catch (err) {
    return handleApiError(err);
  }
}
