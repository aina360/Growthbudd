/**
 * Past returns on a proposal, brought up to date just before it is sent.
 *
 * Figures are filled on every save (POST / PATCH /api/proposals), but a draft
 * saved weeks ago would otherwise go out with weeks-old returns. So the send
 * route calls this first: a draft or ready proposal whose figures are missing
 * or over a week old gets fresh ones. A proposal the client has seen is never
 * touched — it keeps the figures they saw.
 *
 * Two short transactions around the network call, never one held open across
 * it; the write is skipped if the proposal changed in between.
 */

import { and, eq, inArray } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { proposals } from "@/db/schema";
import { performanceStale, withSchemePerformance } from "@/lib/mf/scheme-performance";

const BEFORE_SENDING = ["draft", "ready"] as const;

export async function refreshProposalPerformance(tenantId: string, proposalId: string): Promise<void> {
  try {
    const row = await withTenant(tenantId, async (tx) =>
      (await tx
        .select({ products: proposals.products, status: proposals.status, updatedAt: proposals.updatedAt })
        .from(proposals)
        .where(and(eq(proposals.id, proposalId), eq(proposals.tenantId, tenantId)))
        .limit(1))[0],
    );
    if (!row || !(BEFORE_SENDING as readonly string[]).includes(row.status as string)) return;
    const products = Array.isArray(row.products) ? (row.products as any[]) : [];
    if (!performanceStale(products)) return;
    const next = await withSchemePerformance(products, products);
    await withTenant(tenantId, (tx) =>
      tx
        .update(proposals)
        .set({ products: next as any })
        .where(and(
          eq(proposals.id, proposalId),
          eq(proposals.tenantId, tenantId),
          inArray(proposals.status, [...BEFORE_SENDING] as any),
          eq(proposals.updatedAt, row.updatedAt),
        )),
    );
  } catch {
    // Never stop a send over returns: the figures from the last save stand.
  }
}
