/**
 * Where a proposal is sent: the client's (or lead's) email and mobile AS THEY
 * ARE NOW, not as they were when it was created.
 *
 * A proposal copies both at creation and nothing refreshed them, so an email
 * added to the profile afterwards still read "No email on file" and a corrected
 * one kept going to the old address. While a proposal can still be sent the
 * record decides — a removed address is not used either. Once the client has
 * answered (or a newer version replaced it) the stored values are history.
 */

import { and, eq } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { investors, leads } from "@/db/schema";

const SETTLED = ["accepted", "partially_approved", "executed", "rejected", "superseded"];

type Contact = { email: string | null; phone: string | null };
type Proposal = { status: string; recipientEmail: string | null; recipientPhone: string | null };

/** `record` is the client / lead behind the proposal, or null when there is none to read. */
export function applyCurrentContact<P extends Proposal>(p: P, record: Contact | null): P {
  if (!record || SETTLED.includes(p.status)) return p;
  return { ...p, recipientEmail: record.email?.trim() || null, recipientPhone: record.phone?.trim() || null };
}

export async function withCurrentContact<P extends Proposal & { tenantId: string; investorId: string | null; leadId: string | null }>(
  tx: Tx,
  p: P,
): Promise<P> {
  if (SETTLED.includes(p.status)) return p;
  // A family proposal's investorId is the family head.
  const [record] = p.investorId
    ? await tx.select({ email: investors.email, phone: investors.phone }).from(investors)
        .where(and(eq(investors.id, p.investorId), eq(investors.tenantId, p.tenantId))).limit(1)
    : p.leadId
      ? await tx.select({ email: leads.email, phone: leads.phone }).from(leads)
          .where(and(eq(leads.id, p.leadId), eq(leads.tenantId, p.tenantId))).limit(1)
      : [];
  return applyCurrentContact(p, record ?? null);
}
