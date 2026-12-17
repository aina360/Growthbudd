import type { ReactNode } from "react";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { portalContext } from "@/lib/client-portal/context";
import { loadClientNseSettings } from "@/lib/client-portal/nse";
import { FirmMark, RegulatoryFooter } from "@/components/client-portal/Chrome";
import { ClientNavLinks, LogoutButton, MemberSwitcher } from "@/components/client-portal/ClientHeaderControls";

export const dynamic = "force-dynamic";
/** The firm's name in the tab, never the CRM's: the client's relationship is with the firm. */
export async function generateMetadata() {
  const { firm } = await portalContext();
  return { title: { absolute: `My investments · ${firm.name}` } };
}

export default async function ClientAppLayout({ children }: { children: ReactNode }) {
  const { session, firm } = await portalContext();
  // Orders: when the firm takes clients' own NSE orders, or this member already has some.
  const showOrders = await withTenant(session.tenantId, async (tx) => {
    const s = await loadClientNseSettings(tx, session.tenantId);
    if (s.enabled && s.kinds.length) return true;
    const r = await tx.execute(sql`SELECT 1 FROM nse_orders WHERE investor_id = ${session.viewing.id}::uuid LIMIT 1`);
    return r.rows.length > 0;
  });
  return (
    <div className="min-h-screen bg-secondary/40 flex flex-col">
      <header className="border-b bg-card sticky top-0 z-20">
        <div className="mx-auto max-w-5xl px-4 py-3 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <FirmMark firm={firm} />
            <div className="flex items-center gap-4">
              <MemberSwitcher members={session.members.map((m) => ({ id: m.id, name: m.name }))} viewingId={session.viewing.id} />
              <LogoutButton />
            </div>
          </div>
          <ClientNavLinks hide={showOrders ? [] : ["/client/orders"]} />
        </div>
      </header>
      <main className="flex-1 mx-auto w-full max-w-5xl px-4 py-6 space-y-6">{children}</main>
      <RegulatoryFooter firm={firm} />
    </div>
  );
}
