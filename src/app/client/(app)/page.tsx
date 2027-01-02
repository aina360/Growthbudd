import Link from "next/link";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/button-class";
import { InlineEmpty } from "@/components/common/EmptyState";
import { formatDate, formatMoney } from "@/lib/format";
import { forViewed, portalContext } from "@/lib/client-portal/context";
import { loadFds, loadPolicies, loadProfile, loadRequests, loadSips, loadValuation, type ClientSip } from "@/lib/client-portal/data";
import { coverTotals, fundReturn, fundTags, isOpen, portfolioTotals, type FundTags } from "@/lib/client-portal/portfolio-core";
import { loadPortfolio } from "@/lib/client-portal/portfolio";
import { istToday } from "@/lib/finance/month-end-dates";
import type { SchemeHolding } from "@/lib/finance/valuation";
import { PageTitle, ProgressBar, money, pct } from "@/components/client-portal/bits";
import { AllocationCard, CardFlow, FundChips, TotalsTiles, ValueHistoryCard } from "@/components/client-portal/PortfolioParts";
import { FamilyHome, WhoseSwitch } from "@/components/client-portal/FamilyHome";
import { loadGoalGps } from "@/lib/client-portal/goal-gps-data";
import { STATE, stateBadge } from "@/components/client-portal/gps/look";
import { intlDigits } from "@/lib/phone";

export const dynamic = "force-dynamic";

const OPEN = new Set(["open", "in_progress", "waiting_customer", "escalated", "new"]);
const FUNDS_SHOWN = 6;

export default async function ClientHome({ searchParams }: { searchParams: Promise<{ who?: string }> }) {
  // The whole family: for the head, over the members they may open one by one.
  const { session } = await portalContext();
  const family = session.members.length > 1 && session.viewing.id === session.investorId;
  if (family && (await searchParams).who === "family") return <FamilyHome />;

  const d = await forViewed(async (tx, id, ctx) => {
    // One transaction runs one query at a time: sequential, never Promise.all.
    const profile = await loadProfile(tx, id);
    const v = await loadValuation(tx, id);
    const sips = await loadSips(tx, id);
    const goals = (await loadGoalGps(tx, id)).goals;
    const policies = await loadPolicies(tx, id);
    const fds = await loadFds(tx, id);
    const requests = await loadRequests(tx, id);
    const portfolio = await loadPortfolio(tx, [v]);
    return { profile, v, sips, goals, policies, fds, requests, portfolio, self: ctx.session.viewing.id === ctx.session.investorId };
  });
  const { profile, v, sips, goals, policies, fds, requests, portfolio } = d;
  const funds = v.holdings.filter(isOpen);
  const tags = fundTags(funds, sips, goals);
  const deposits = fds.filter((f) => f.status === "active").reduce((s, f) => s + f.principal, 0);
  const others = [...(deposits > 0 ? [{ label: "Fixed deposits", amount: deposits }] : []), ...coverTotals(policies)];
  const split = portfolio.split;
  const activeSips = sips.filter((s) => s.status === "active");
  const sipMonthly = activeSips.reduce((s, x) => s + x.monthly, 0);
  const soon = (iso: string | null, days: number) => !!iso && Date.parse(iso) - Date.now() < days * 86_400_000 && Date.parse(iso) >= Date.now() - 86_400_000;
  const dues = [
    ...policies.filter((p) => soon(p.nextDue, 45)).map((p) => ({ key: `p${p.id}`, what: `Premium · ${p.insurer ?? p.planName ?? "Policy"}`, on: p.nextDue!, amount: p.premium })),
    ...fds.filter((f) => f.status === "active" && soon(f.maturityDate, 45)).map((f) => ({ key: `f${f.id}`, what: `FD matures · ${f.issuer}`, on: f.maturityDate!, amount: f.maturityAmount ?? f.principal })),
  ].sort((a, b) => a.on.localeCompare(b.on));
  const openRequests = requests.filter((r) => OPEN.has(r.status)).length;
  const firstName = (profile?.name ?? "").split(/\s+/)[0];

  return (
    <>
      <PageTitle action={family ? <WhoseSwitch who="me" /> : undefined}>{d.self ? `Hello, ${firstName}` : profile?.name}</PageTitle>

      <TotalsTiles t={portfolioTotals([v])} day={portfolio.day} asOf={v.asOf} estimate={v.investedEstimate}>
        <p className="text-2xs text-muted-foreground">
          Mutual funds valued at the latest AMFI NAV on the units in your registrar (CAMS / KFintech) statements. A purchase made in the last few days may not show yet.
        </p>
      </TotalsTiles>

      {portfolio.history && <ValueHistoryCard history={portfolio.history} />}

      <CardFlow>
        {(split.classes.length > 0 || others.length > 0) && <AllocationCard split={split} rows={others} />}
        {funds.length > 0 && <FundsCard funds={funds} tags={tags} hasGoals={goals.length > 0} />}

        <Card>
          <CardHeader title="SIPs" action={<Link href="/client/investments#sips" className="text-sm text-primary hover:underline">All</Link>} />
          <CardBody>
            {activeSips.length === 0 ? <InlineEmpty message="No active SIP." /> : (
              <div className="space-y-2">
                <div className="text-sm text-muted-foreground">{activeSips.length} active · {money(sipMonthly)} a month</div>
                <ul className="divide-y">
                  {activeSips.slice(0, 5).map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                      <span className="min-w-0 truncate">{s.schemeName}</span>
                      <span className="shrink-0 text-right tabular-nums">{money(s.amount)}<span className="block text-2xs text-muted-foreground">{s.nextOn ? `Next ${formatDate(s.nextOn, "dayMonth")}` : s.frequency}</span></span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Goals" action={<Link href="/client/goals" className="text-sm text-primary hover:underline">Open</Link>} />
          <CardBody>
            {goals.length === 0 ? <InlineEmpty message="No goal yet." action={{ href: "/client/goals", label: "Add a goal" }} /> : (
              <ul className="space-y-3">
                {goals.slice(0, 4).map((g) => {
                  // The Goals page's live verdict, so the two pages never disagree.
                  const progress = g.target > 0 ? (g.value / g.target) * 100 : 0;
                  return (
                    <li key={g.id} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <Link href={`/client/goals/${g.id}`} className="font-medium hover:underline truncate">{g.name}</Link>
                        <Badge tone={g.onHold ? "neutral" : STATE[g.state].tone} raw>{g.onHold ? "On hold" : stateBadge(g.state, g.shortPerMonth, (n) => formatMoney(n, { scale: "full" }))}</Badge>
                      </div>
                      <ProgressBar value={progress} tone={g.state === "behind" ? "warning" : g.state === "reached" || g.state === "on_track" ? "success" : "primary"} />
                      <div className="text-2xs text-muted-foreground">{money(g.value)} of {money(g.target)} · by {formatDate(g.targetDate, "monthYear")}</div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardBody>
        </Card>

        {profile?.rm && (
          <Card>
            <CardHeader title="Your relationship manager" />
            <CardBody className="space-y-3">
              <div className="flex items-center gap-3">
                {profile.rm.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={profile.rm.avatarUrl} alt="" className="size-11 rounded-full object-cover" />
                ) : (
                  <div className="grid size-11 place-items-center rounded-full bg-secondary font-semibold">{profile.rm.name.slice(0, 1)}</div>
                )}
                <div className="min-w-0">
                  <div className="font-medium">{profile.rm.name}</div>
                  {profile.nextReviewAt && <div className="text-2xs text-muted-foreground">Next review {formatDate(profile.nextReviewAt, "monthYear")}</div>}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {profile.rm.phone && <a className={buttonClass("secondary", "sm")} href={`tel:${profile.rm.phone}`}>Call</a>}
                {profile.rm.phone && <a className={buttonClass("secondary", "sm")} href={`https://wa.me/${intlDigits(profile.rm.phone)}`} target="_blank" rel="noreferrer">WhatsApp</a>}
                {profile.rm.email && <a className={buttonClass("secondary", "sm")} href={`mailto:${profile.rm.email}`}>Email</a>}
              </div>
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader title="Coming up" />
          <CardBody>
            {dues.length === 0 && openRequests === 0 ? <InlineEmpty message="Nothing due in the next 45 days." /> : (
              <ul className="divide-y text-sm">
                {dues.map((x) => (
                  <li key={x.key} className="flex items-center justify-between gap-3 py-2">
                    <span className="min-w-0 truncate">{x.what}</span>
                    <span className="shrink-0 text-right tabular-nums">{formatDate(x.on)}<span className="block text-2xs text-muted-foreground">{money(x.amount)}</span></span>
                  </li>
                ))}
                {openRequests > 0 && (
                  <li className="flex items-center justify-between gap-3 py-2">
                    <span>Open requests</span>
                    <Link href="/client/requests" className="text-primary hover:underline">{openRequests}</Link>
                  </li>
                )}
              </ul>
            )}
          </CardBody>
        </Card>
      </CardFlow>
    </>
  );
}

/** The largest funds, each with its SIP and its goal. */
function FundsCard({ funds, tags, hasGoals }: { funds: SchemeHolding[]; tags: Array<FundTags<ClientSip>>; hasGoals: boolean }) {
  const today = istToday();
  return (
    <Card>
      <CardHeader title="Your funds" action={<Link href="/client/investments" className="text-sm text-primary hover:underline">{funds.length > FUNDS_SHOWN ? `All ${funds.length}` : "Details"}</Link>} />
      <CardBody>
        <ul className="divide-y">
          {funds.slice(0, FUNDS_SHOWN).map((h, i) => {
            const ret = fundReturn(h, today);
            return (
              <li key={i} className="flex items-start justify-between gap-3 py-2.5 text-sm first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <div className="font-medium">{h.schemeName ?? "Scheme"}</div>
                  <FundChips tags={tags[i]} hasGoals={hasGoals} />
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  {money(h.currentValue)}
                  {ret && <div className="text-2xs text-muted-foreground">{pct(ret.fraction)}{ret.yearly ? " a year" : " so far"}</div>}
                </div>
              </li>
            );
          })}
        </ul>
      </CardBody>
    </Card>
  );
}
