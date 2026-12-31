/** The client's insurance in four figures (flag "insuranceLeads"). Nothing is shown for a client with no policy and no claim. */

import { withTenant } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { loadClientInsuranceFigures, renewalNote } from "@/lib/insurance/client-figures";
import { formatMoney } from "@/lib/format";
import { day, Tile, tileGrid } from "@/components/investors/ClientHeadlineTiles";

const SOON_DAYS = 30;

export async function ClientInsuranceTiles({ session, investorId }: { session: SessionUser; investorId: string }) {
  const f = await withTenant(session.tenantId, (tx) => loadClientInsuranceFigures(tx, session.tenantId, investorId),
    { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles });
  // Without "View insurance policies" a person sees that there is cover and when it renews, never what it costs.
  const seesPremium = can(session.roles, "insurance.view", session.permissions), seesClaims = can(session.roles, "insurance.claims.view", session.permissions);
  if (!f.policies && !(seesClaims && f.claims)) return null;
  return (
    <div className={tileGrid(2 + Number(seesPremium) + Number(seesClaims))} role="group" aria-label="Insurance">
      <Tile label="Active policies" href="#rp-insurance" value={f.inForce} empty={!f.inForce} sub={`${f.policies} on file`} />
      {seesPremium && <Tile label="Annual premium" href="#rp-insurance" value={f.premium > 0 ? formatMoney(f.premium) : "—"} empty={!(f.premium > 0)} sub="active policies" />}
      <Tile label="Next renewal" href="#rp-insurance" value={f.next ? day(f.next.on) : "—"} empty={!f.next}
        tone={f.overdue ? "danger" : f.next && f.next.days <= SOON_DAYS ? "warning" : undefined} sub={renewalNote(f)} />
      {seesClaims && <Tile label="Open claims" href="#rp-claims" value={f.openClaims} empty={!f.openClaims} sub={`${f.claims} in all`} />}
    </div>
  );
}
