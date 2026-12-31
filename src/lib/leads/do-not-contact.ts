/** Leads who asked not to be contacted: nothing goes to them by mail, WhatsApp or SMS, and as a client they start opted out. */

import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { consents, leads } from "@/db/schema";

export const DO_NOT_CONTACT_REASON = "This lead asked not to be contacted";

export const readYes = (v: unknown): boolean => /^(yes|y|true|1)$/i.test(String(v ?? "").trim());

export async function leadOptedOut(tx: Tx, tenantId: string, leadId: string): Promise<boolean> {
  const [l] = await tx.select({ no: leads.doNotContact }).from(leads).where(and(eq(leads.id, leadId), eq(leads.tenantId, tenantId))).limit(1);
  return l?.no === true;
}

/** The same, for a mail already written down as a communication. */
export async function messageLeadOptedOut(tx: Tx, tenantId: string, communicationId: string): Promise<boolean> {
  const r = await tx.execute(sql`SELECT 1 FROM communications c JOIN leads l ON l.id = c.lead_id AND l.tenant_id = c.tenant_id WHERE c.id = ${communicationId}::uuid AND c.tenant_id = ${tenantId}::uuid AND l.do_not_contact`);
  return r.rows.length > 0;
}

/** The lead became a client: the opt-out goes with them, on every channel. */
export async function carryOptOut(tx: Tx, tenantId: string, investorId: string): Promise<void> {
  const now = new Date();
  await tx.insert(consents)
    .values((["whatsapp", "email", "sms", "call"] as const).map((channel) => ({ tenantId, investorId, channel, scope: "all" as const, status: "revoked" as const, revokedAt: now, source: "manual" as const })))
    .onConflictDoUpdate({ target: [consents.tenantId, consents.investorId, consents.channel, consents.scope], set: { status: "revoked", revokedAt: now, updatedAt: now } });
}
