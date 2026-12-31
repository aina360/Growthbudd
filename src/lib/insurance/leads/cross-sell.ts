/** Insurance cross-sell on a client: what they hold, what to offer, and the client a one-click lead is for. Server only. */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { investors } from "@/db/schema";
import type { SessionUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { leadScopeSql } from "@/lib/leads/access";
import { loadViewableInvestor } from "@/lib/investors/access";
import { CLOSED_STAGES, insuranceLeadStatus } from "./core";
import { clientKind, heldPerRecord, heldProduct, offersFor, type ClientKind, type Holding } from "./cross-sell-core";
import { inList } from "../book";

type Client = typeof investors.$inferSelect;
export type CrossSellLead = { id: string; status: string; canOpen: boolean };
export type InsuranceCrossSell = { kind: ClientKind; held: Holding[]; offers: Array<{ product: string; reason: string; lead: CrossSellLead | null }> };

/** Leads still being worked that are for this client: opened from their page, or typed in under the same name and phone. */
const openLeadsOf = (c: Pick<Client, "id" | "tenantId" | "name" | "phone">) => {
  const phone = (c.phone ?? "").replace(/[^0-9]/g, "").slice(-10);
  return sql`l.tenant_id = ${c.tenantId}::uuid AND l.insurance_product IS NOT NULL AND l.converted_investor_id IS NULL
    AND COALESCE(l.stage, 'new') NOT IN (${inList(CLOSED_STAGES)}) AND COALESCE(l.lost_reason, '') <> '__deleted__'
    AND (l.client_investor_id = ${c.id}::uuid
      OR (l.client_investor_id IS NULL AND l.phone_normalized = ${phone.length === 10 ? phone : null} AND lower(btrim(l.name)) = lower(btrim(${c.name}))))`;
};

/** Null for a client who has left or passed away: nothing to offer. */
export async function loadInsuranceCrossSell(tx: Tx, session: SessionUser, c: Client): Promise<InsuranceCrossSell | null> {
  if (["closed", "exited"].includes(c.status ?? "") || c.dateOfDemise) return null;
  const policies = (await tx.execute(sql`
    SELECT p.policy_type, p.details->>'product' AS product, p.investor_id <> ${c.id}::uuid AS family
      FROM insurance_policies p
     WHERE p.tenant_id = ${c.tenantId}::uuid AND p.status NOT IN ('lapsed', 'surrendered', 'cancelled', 'matured')
       AND (p.investor_id = ${c.id}::uuid OR p.investor_id IN (
         SELECT m.id FROM investors m WHERE m.tenant_id = ${c.tenantId}::uuid AND m.family_id = ${c.familyId ?? null}::uuid AND m.deleted_at IS NULL))
     ORDER BY family, p.policy_start_date DESC NULLS LAST`)).rows as Array<{ policy_type: string; product: string | null; family: boolean }>;
  const all: Holding[] = [
    ...policies.filter((p) => !p.family).map((p) => ({ product: heldProduct(p.policy_type, p.product) })),
    ...heldPerRecord(c).map((product) => ({ product })),
    ...policies.filter((p) => p.family).map((p) => ({ product: heldProduct(p.policy_type, p.product), family: true })),
  ];
  const held = all.filter((h, i) => all.findIndex((x) => x.product === h.product) === i);
  const kind = clientKind(c);
  const offers = offersFor(kind, held);
  if (!offers.length) return { kind, held, offers: [] };

  const seesLeads = can(session.roles, "lead.view.all", session.permissions) || can(session.roles, "lead.view.assigned", session.permissions);
  const leads = (await tx.execute(sql`
    SELECT l.id, l.insurance_product, l.stage, l.lost_reason, (${seesLeads ? leadScopeSql(session, "l") : sql`FALSE`}) AS can_open
      FROM leads l WHERE ${openLeadsOf(c)} ORDER BY l.created_at DESC`)).rows as Array<{ id: string; insurance_product: string; stage: string; lost_reason: string | null; can_open: boolean }>;
  return {
    kind, held,
    offers: offers.map((o) => {
      const l = leads.find((x) => x.insurance_product === o.product);
      return { ...o, lead: l ? { id: l.id, status: insuranceLeadStatus({ stage: l.stage, lostReason: l.lost_reason })?.label ?? "Open", canOpen: l.can_open } : null };
    }),
  };
}

/** The client an insurance lead is opened for: their own details go on it, and one open lead per product. */
export async function clientForLead(tx: Tx, session: SessionUser, investorId: string, product: string) {
  const refuse = (message: string, status: number) => Object.assign(new Error(message), { status });
  const c = await loadViewableInvestor(tx, session, investorId);
  if (!c || c.mergedIntoId) throw refuse("Client not found", 404);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`insurance-lead:${investorId}:${product}`}))`);
  const open = (await tx.execute(sql`SELECT 1 FROM leads l WHERE ${openLeadsOf(c)} AND l.insurance_product = ${product} LIMIT 1`)).rows.length;
  if (open) throw refuse(`${c.name} already has an open ${product} lead.`, 409);
  const rm = c.rmId ? (await tx.execute(sql`SELECT 1 FROM users WHERE id = ${c.rmId}::uuid AND tenant_id = ${c.tenantId}::uuid AND status = 'active'`)).rows.length : 0;
  return { name: c.name, email: c.email ?? undefined, phone: c.phone ?? undefined, branchId: c.branchId, rmId: rm ? c.rmId : null };
}
