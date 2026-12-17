/**
 * What the CRM does when NSE accepts an order (called from syncOrders, in the
 * same transaction that records the status):
 *
 *  1. Draft a Business Entry for it — once (`nse_orders.business_entry_id`).
 *     A DRAFT, never confirmed: Operations confirms it as for any other entry,
 *     and only then does it count, email the client or join the SIP book.
 *  2. A purchase or SIP moves the client's open mutual-fund opportunity past
 *     its "Transaction" step (to Operations' review), exactly as the step's own
 *     "Order placed" button does. Won still waits for the RTA check.
 *
 * Each runs in a savepoint: a failure here never loses the status update.
 */

import { and, asc, eq } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { investors } from "@/db/schema/investors";
import { nseOrders } from "@/db/schema/nse";
import { clientOpportunities } from "@/db/schema/opportunities";
import { insertBusinessEntry } from "@/lib/business/create-entry";
import { ensureInstanceFor } from "@/lib/blueprints/poly-engine";
import { runStepAction } from "@/lib/opportunities/steps";
import { indiaTodayIso } from "./payloads";
import { entryDraftFor } from "./entry-draft";

type Order = typeof nseOrders.$inferSelect;

export async function onNseOrderAccepted(tx: Tx, tenantId: string, o: Order): Promise<void> {
  if (!o.investorId) return;
  const [client] = await tx
    .select({ id: investors.id, name: investors.name, rmId: investors.rmId })
    .from(investors)
    .where(and(eq(investors.id, o.investorId), eq(investors.tenantId, tenantId)))
    .limit(1);
  if (!client) return;
  const actor = o.placedBy ?? client.rmId;
  if (!actor) return;

  if (!o.businessEntryId) {
    try {
      await tx.transaction(async (sp) => {
        const input = entryDraftFor(o, client, indiaTodayIso());
        const { entryId } = await insertBusinessEntry(sp as unknown as Tx, { tenantId, userId: actor }, input, { registerSips: false });
        await sp.update(nseOrders).set({ businessEntryId: entryId }).where(eq(nseOrders.id, o.id));
      });
    } catch (e) {
      console.warn("[nse] business entry draft skipped", o.id, e);
    }
  }

  const amount = Number(o.amount ?? 0);
  if ((o.kind === "purchase" || o.kind === "xsip") && amount > 0) {
    const opps = await tx
      .select({ id: clientOpportunities.id, ownerId: clientOpportunities.ownerId })
      .from(clientOpportunities)
      .where(
        and(
          eq(clientOpportunities.tenantId, tenantId),
          eq(clientOpportunities.investorId, client.id),
          eq(clientOpportunities.pipeline, "mf"),
          eq(clientOpportunities.status, "open")
        )
      )
      .orderBy(asc(clientOpportunities.createdAt));
    for (const opp of opps) {
      try {
        const inst = await ensureInstanceFor(tx, tenantId, "opportunity", opp.id);
        if (inst.currentStageKey !== "mf_transaction") continue;
        await tx.transaction(async (sp) => {
          const r = await runStepAction(sp as unknown as Tx, { tenantId, userId: actor }, opp.id, {
            action: "order_placed",
            amount,
            orderNo: o.exchangeRef ?? o.memberUniqueId,
            on: indiaTodayIso(),
          });
          if (!r.ok) console.warn("[nse] opportunity not moved", opp.id, r.error);
        });
      } catch (e) {
        console.warn("[nse] opportunity step skipped", opp.id, e);
      }
      break; // the oldest open one at that step, as a booked product does
    }
  }
}
