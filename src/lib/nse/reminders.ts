/**
 * NSE events the automation recipes listen to (src/lib/recipes/nse_*.ts).
 * The order, payment and mandate events are written where the change happens
 * (service.ts); the two "still waiting" events are written here, once per order,
 * by the 30-minute status sync:
 *
 *   nse.order_awaiting_client  placed 24 h ago, client has not authorised
 *   nse.payment_pending        payment asked for 24 h ago, not paid
 *
 * Each carries the link the client needs (`link`) and a one-line description
 * (`what`, e.g. "purchase of ₹5,000 in …"), so a recipe can resend NSE's link without another call to NSE.
 * Orders older than a week are not chased: a firm switching this on must not
 * mail every client its old orders.
 */
import { sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { eventsOutbox } from "@/db/schema/outbox";
import { ensureStarterTemplate } from "@/lib/templates/ensure";
import { describeOrder } from "./events-core";

const SYS = { roles: ["system"] };
export const AUTH_REMINDER_HOURS = 24;
export const PAYMENT_REMINDER_HOURS = 24;
const MAX_AGE_DAYS = 7;

type Waiting = {
  id: string;
  investor_id: string;
  kind: string;
  scheme_name: string | null;
  amount: string | null;
  exchange_ref: string | null;
  link: string | null;
  payment_mode: string | null;
};

async function ownerOf(tx: Tx, tenantId: string): Promise<string | null> {
  const r = await tx.execute(sql`
    SELECT u.id FROM users u
     WHERE u.tenant_id = ${tenantId}::uuid AND u.status = 'active' AND 'owner' = ANY(u.roles)
     ORDER BY u.created_at LIMIT 1`);
  return (r.rows[0] as { id?: string } | undefined)?.id ?? null;
}

/** Write the one-off "still waiting" events for one firm. Returns how many were written. */
export async function emitNseReminders(tenantId: string): Promise<number> {
  return withTenant(tenantId, async (tx) => {
    const auth = (
      await tx.execute(sql`
        UPDATE nse_orders SET auth_reminder_at = now()
         WHERE tenant_id = ${tenantId}::uuid
           AND status = 'placed' AND auth_reminder_at IS NULL AND investor_id IS NOT NULL
           AND COALESCE(placed_at, created_at) < now() - make_interval(hours => ${AUTH_REMINDER_HOURS}::int)
           AND COALESCE(placed_at, created_at) > now() - make_interval(days => ${MAX_AGE_DAYS}::int)
        RETURNING id, investor_id, kind, scheme_name, amount, exchange_ref,
                  COALESCE(payment_link, auth_link) AS link, payment_mode`)
    ).rows as Waiting[];
    const pay = (
      await tx.execute(sql`
        UPDATE nse_orders SET payment_reminder_at = now()
         WHERE tenant_id = ${tenantId}::uuid
           AND kind = 'purchase' AND payment_status IN ('requested', 'pending')
           AND payment_reminder_at IS NULL AND investor_id IS NOT NULL
           AND payment_requested_at < now() - make_interval(hours => ${PAYMENT_REMINDER_HOURS}::int)
           AND payment_requested_at > now() - make_interval(days => ${MAX_AGE_DAYS}::int)
        RETURNING id, investor_id, kind, scheme_name, amount, exchange_ref,
                  COALESCE(payment_link, auth_link) AS link, payment_mode`)
    ).rows as Waiting[];
    if (!auth.length && !pay.length) return 0;

    // The recipes' email is the editable "NSE — authorise your request" starter.
    const owner = await ownerOf(tx, tenantId);
    if (owner) await ensureStarterTemplate(tx, tenantId, owner, "nse_authorise");

    const write = (kind: string, o: Waiting) =>
      tx.insert(eventsOutbox).values({
        tenantId,
        kind,
        entityType: "investor",
        entityId: o.investor_id,
        after: {
          orderId: o.id,
          kind: o.kind,
          schemeName: o.scheme_name,
          amount: o.amount == null ? null : Number(o.amount),
          exchangeRef: o.exchange_ref,
          paymentMode: o.payment_mode,
          link: o.link,
          what: describeOrder(o),
        },
        meta: { trigger: "nse_reminder" },
      });
    for (const o of auth) await write("nse.order_awaiting_client", o);
    for (const o of pay) await write("nse.payment_pending", o);
    return auth.length + pay.length;
  }, SYS);
}

/** A payment's status moved: written by the sync and by "Check payment". */
export async function notePaymentChange(
  tx: Tx,
  tenantId: string,
  o: { id: string; investorId: string | null; kind: string; schemeName: string | null; amount: string | null; exchangeRef: string | null },
  from: string | null,
  to: string,
  mode: string | null,
) {
  if (!o.investorId || from === to || (to !== "paid" && to !== "failed")) return;
  await tx.insert(eventsOutbox).values({
    tenantId,
    kind: to === "paid" ? "nse.payment_received" : "nse.payment_failed",
    entityType: "investor",
    entityId: o.investorId,
    before: { paymentStatus: from },
    after: {
      orderId: o.id,
      kind: o.kind,
      schemeName: o.schemeName,
      amount: o.amount == null ? null : Number(o.amount),
      exchangeRef: o.exchangeRef,
      paymentStatus: to,
      paymentMode: mode,
      what: describeOrder(o),
    },
    meta: {},
  });
}
