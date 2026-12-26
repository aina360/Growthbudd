/**
 * What the proposal PDF needs beyond the proposal row: the firm's brand and
 * contact details, the RM who prepared it (name, EUIN, contact, signature) and
 * the client's own risk profile. One loader, so the RM's download, the email
 * attachment and the client's link always print the same document.
 */

import { and, eq } from "drizzle-orm";
import { investors, users } from "@/db/schema";
import type { ProposalBrand, ProposalClient, ProposalPreparer } from "./proposal-pdf";
import { realEmail } from "@/lib/auth/username-login";
import { loadProposalPeople } from "@/lib/proposals/members";
import { peopleOnLines } from "@/lib/proposals/members-core";
import { proposalAllocation, type AllocationView } from "@/lib/proposals/allocation";
import { goalEffect } from "@/lib/proposals/goal-effect";

type Tx = any;

export function proposalBrand(t: any): ProposalBrand {
  return {
    displayName: t?.displayName,
    legalName: t?.legalName,
    arn: t?.arn,
    euin: t?.euin,
    primaryColor: t?.primaryColor,
    secondaryColor: t?.secondaryColor,
    logoUrl: t?.logoUrl,
    address: t?.address ?? null,
    phone: t?.phone ?? null,
    email: t?.email ?? null,
    website: t?.website ?? null,
  };
}

export async function loadProposalPdfPeople(
  tx: Tx,
  p: {
    tenantId: string; preparedByUserId?: string | null; investorId?: string | null;
    familyId?: string | null; leadId?: string | null; status?: string | null; products?: unknown;
  },
): Promise<{ preparedBy: ProposalPreparer | null; client: ProposalClient | null; allocation: AllocationView | null; goals: string[] }> {
  const [preparer] = p.preparedByUserId
    ? await tx
        .select({ name: users.name, euin: users.euin, phone: users.phone, email: users.email, signatureUrl: users.signatureUrl })
        .from(users)
        .where(and(eq(users.id, p.preparedByUserId), eq(users.tenantId, p.tenantId)))
        .limit(1)
    : [];
  const preparedBy = preparer ? { ...preparer, email: realEmail(preparer.email) } : undefined;
  const [client] = p.investorId
    ? await tx
        .select({
          riskProfile: investors.riskProfile,
          riskProfileSignedAt: investors.riskProfileSignedAt,
          riskProfileProvisional: investors.riskProfileProvisional,
        })
        .from(investors)
        .where(and(eq(investors.id, p.investorId), eq(investors.tenantId, p.tenantId)))
        .limit(1)
    : [];
  // Today's mix vs after, and the goals it moves — while it is a proposal.
  let allocation: AllocationView | null = null;
  let goals: string[] = [];
  const products = Array.isArray(p.products) ? p.products : [];
  if (products.length && (!p.status || OPEN.has(p.status)) && (p.investorId || p.familyId)) {
    try {
      const people = await loadProposalPeople(tx, p.tenantId, { investorId: p.investorId ?? null, familyId: p.familyId ?? null, leadId: p.leadId ?? null }, products);
      allocation = proposalAllocation(people, products);
      if (allocation && !(allocation.beforeTotal > 0)) allocation = null;
      goals = peopleOnLines(products, people).flatMap((s) => s.goals).flatMap((g) => {
        const e = goalEffect(g, products);
        return e ? [`${g.name}: on track for ${e.beforePct}% of the target today, ${e.afterPct}% with this proposal.`] : [];
      });
    } catch (e) {
      console.warn("[proposal-pdf] allocation unavailable:", (e as Error)?.message);
    }
  }
  return { preparedBy: preparedBy ?? null, client: client ?? null, allocation, goals };
}

const OPEN = new Set(["draft", "ready", "sent", "viewed", "changes_requested"]);
