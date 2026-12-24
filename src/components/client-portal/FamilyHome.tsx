/**
 * The head's view of the whole family: every member they may open, added up.
 * Server component; the members come from the signed-in session, so an adult who
 * has not shared is never read, let alone counted.
 */
import Link from "next/link";
import { withTenant } from "@/db/client";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { portalContext } from "@/lib/client-portal/context";
import { loadFds, loadPolicies, loadSips, loadValuation, type ClientFd, type ClientPolicy } from "@/lib/client-portal/data";
import { loadPortfolio } from "@/lib/client-portal/portfolio";
import { coverTotals, portfolioTotals } from "@/lib/client-portal/portfolio-core";
import type { InvestorValuation } from "@/lib/finance/valuation";
import { PageTitle, money, pct } from "./bits";
import { OpenMember } from "./ClientHeaderControls";
import { AllocationCard, TotalsTiles, ValueHistoryCard } from "./PortfolioParts";

export function WhoseSwitch({ who }: { who: "me" | "family" }) {
  return (
    <div className="dash-seg">
      <Link href="/client" aria-current={who === "me" ? "page" : undefined}>Me</Link>
      <Link href="/client?who=family" aria-current={who === "family" ? "page" : undefined}>Whole family</Link>
    </div>
  );
}

export async function FamilyHome() {
  const { session } = await portalContext();
  const { people, portfolio } = await withTenant(session.tenantId, async (tx) => {
    const people: Array<{ id: string; name: string; you: boolean; v: InvestorValuation; xirr: number | null; sipMonthly: number; policies: ClientPolicy[]; fds: ClientFd[] }> = [];
    // One transaction runs one query at a time: member after member.
    for (const m of session.members) {
      const v = await loadValuation(tx, m.id);
      const sips = await loadSips(tx, m.id);
      const policies = await loadPolicies(tx, m.id);
      const fds = await loadFds(tx, m.id);
      people.push({ id: m.id, name: m.name, you: m.id === session.investorId, v, xirr: portfolioTotals([v]).xirr, policies, fds, sipMonthly: sips.filter((s) => s.status === "active").reduce((s, x) => s + x.monthly, 0) });
    }
    return { people, portfolio: await loadPortfolio(tx, people.map((p) => p.v)) };
  });
  const asOf = people.reduce<string | null>((m, p) => (p.v.asOf && (!m || p.v.asOf > m) ? p.v.asOf : m), null);
  const deposits = people.flatMap((p) => p.fds).filter((f) => f.status === "active").reduce((s, f) => s + f.principal, 0);
  const others = [...(deposits > 0 ? [{ label: "Fixed deposits", amount: deposits }] : []), ...coverTotals(people.flatMap((p) => p.policies))];
  const valueOf = (v: InvestorValuation) => (v.dataQuality.pricedHoldings > 0 ? v.currentValue : null);

  return (
    <>
      <PageTitle action={<WhoseSwitch who="family" />}>Your family</PageTitle>
      <TotalsTiles t={portfolioTotals(people.map((p) => p.v))} day={portfolio.day} asOf={asOf} />

      {portfolio.history && <ValueHistoryCard history={portfolio.history} />}

      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
        <Card>
          <CardHeader title="Family members" />
          <CardBody className="space-y-3">
            <ul className="divide-y">
              {people.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-sm first:pt-0">
                  <div className="min-w-0">
                    <OpenMember id={p.id} className="block max-w-full truncate font-medium hover:underline">{p.you ? `${p.name} (you)` : p.name}</OpenMember>
                    {p.sipMonthly > 0 && <div className="text-2xs text-muted-foreground">SIP {money(p.sipMonthly)} a month</div>}
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    {money(valueOf(p.v))}
                    {p.xirr != null && <div className="text-2xs text-muted-foreground">{pct(p.xirr)} a year</div>}
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-2xs text-muted-foreground">An adult member is counted here only after they share their investments with you.</p>
          </CardBody>
        </Card>
        {(portfolio.split.classes.length > 0 || others.length > 0) && <AllocationCard split={portfolio.split} rows={others} />}
      </div>
    </>
  );
}
