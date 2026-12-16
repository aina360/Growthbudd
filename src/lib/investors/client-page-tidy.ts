/**
 * Contact that counts (client page Design B, 2026-12-16, every firm).
 *
 * An email or WhatsApp a person sends from the CRM counts as contact with the
 * client (investors.last_contact_at,
 * which the health score, the desk and the reports read). Automated sends —
 * workflows, campaigns, reminders — do not: they go through other routes, and
 * a birthday email is not a conversation.
 */
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";

/** A send's result counts once the message left or is queued to leave. */
export function sendCounts(status: unknown): boolean {
  return status === "sent" || status === "queued";
}

/**
 * Mark the client contacted now. Never throws:
 * the message has already gone, and a failed stamp must not turn that into
 * an error for the RM.
 */
export async function markClientContacted(tenantId: string, investorId: string | null | undefined): Promise<void> {
  if (!investorId) return;
  try {
    await withTenant(tenantId, (tx) =>
      tx.execute(sql`
        UPDATE investors
           SET last_contact_at = GREATEST(COALESCE(last_contact_at, now()), now())
         WHERE id = ${investorId}::uuid AND tenant_id = ${tenantId}::uuid`),
    );
  } catch {
    /* the send stands; the stamp is best-effort */
  }
}
