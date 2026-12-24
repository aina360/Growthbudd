import Link from "next/link";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { InlineEmpty } from "@/components/common/EmptyState";
import { formatDate, humanise } from "@/lib/format";
import { forViewed } from "@/lib/client-portal/context";
import { asOnLabel } from "@/lib/client-portal/core";
import type { SchemeHolding } from "@/lib/finance/valuation";
import { loadFds, loadPolicies, loadSips, loadValuation } from "@/lib/client-portal/data";
import { allocation, fundReturn, fundTags, isOpen } from "@/lib/client-portal/portfolio-core";
import { istToday } from "@/lib/finance/month-end-dates";
import { loadNavFacts } from "@/lib/client-portal/portfolio";
import { loadGoalGps } from "@/lib/client-portal/goal-gps-data";
import { PageTitle, money, pct } from "@/components/client-portal/bits";
import { FundChips, ShareCard } from "@/components/client-portal/PortfolioParts";

export const dynamic = "force-dynamic";

const units = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 3 });

export default async function ClientInvestments() {
  const { v, sips, policies, fds, goals, facts } = await forViewed(async (tx, id) => {
    const v = await loadValuation(tx, id);
    const sips = await loadSips(tx, id);
    const policies = await loadPolicies(tx, id);
    const fds = await loadFds(tx, id);
    const goals = (await loadGoalGps(tx, id)).goals;
    const facts = await loadNavFacts(tx, v.holdings);
    return { v, sips, policies, fds, goals, facts };
  });
  const holdings = v.holdings.filter(isOpen);
  const tags = fundTags(holdings, sips, goals);
  const { categories } = allocation(holdings, facts);
  const byAmc = new Map<string, number>();
  for (const h of holdings) byAmc.set(h.amcName ?? "Other", (byAmc.get(h.amcName ?? "Other") ?? 0) + (h.currentValue ?? 0));
  const total = holdings.reduce((s, h) => s + (h.currentValue ?? 0), 0);
  const amcs = [...byAmc.entries()].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value, pct: total > 0 ? (value / total) * 100 : 0 }));
  const asOn = asOnLabel(v.asOf);
  const today = istToday();
  const about = (h: SchemeHolding) => [h.amcName, h.folioNumbers.length ? `Folio ${h.folioNumbers.join(", ")}` : null, h.historyCoverage === "ledger" && h.startDate ? `Since ${formatDate(h.startDate, "monthYear")}` : null].filter(Boolean).join(" · ");
  const gain = (h: SchemeHolding) => {
    const ret = fundReturn(h, today);
    return (
      <>
        <span className={h.gain == null ? "" : h.gain >= 0 ? "text-success" : "text-destructive"}>{money(h.gain)}</span>
        {ret && <div className="text-2xs text-muted-foreground">{pct(ret.fraction)}{ret.yearly ? " a year" : " so far"}</div>}
        {!!h.realisedGain && Math.abs(h.realisedGain) >= 1 && <div className="text-2xs text-muted-foreground">Booked {money(h.realisedGain)}</div>}
        {!!h.dividend && h.dividend >= 1 && <div className="text-2xs text-muted-foreground">Dividend {money(h.dividend)}</div>}
      </>
    );
  };

  return (
    <>
      <PageTitle action={<Link href="/client/transactions" className="text-sm text-primary hover:underline">Transactions</Link>}>Investments</PageTitle>

      <Card>
        <CardHeader title="Mutual funds" subtitle={holdings.some((h) => h.currentValue != null) ? `${money(total)}${asOn ? ` · as on ${asOn}` : ""}` : undefined} />
        <CardBody padded={false}>
          {holdings.length === 0 ? <InlineEmpty message="No mutual fund holdings on record." /> : (
            <>
            {/* Phones: the value and the gain without scrolling sideways. */}
            <ul className="divide-y md:hidden">
              {holdings.map((h, i) => (
                <li key={i} className="flex items-start justify-between gap-3 px-5 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium">{h.schemeName ?? "Scheme"}</div>
                    <div className="text-2xs text-muted-foreground">{about(h)}</div>
                    <div className="text-2xs text-muted-foreground">{units(h.netUnits)} units{h.latestNav != null ? ` at ₹${h.latestNav.toFixed(4)}` : ""}</div>
                    <FundChips tags={tags[i]} hasGoals={goals.length > 0} />
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <div className="font-medium">{money(h.currentValue)}</div>
                    {(h.investedNet ?? h.investedEstimate) != null && <div className="text-2xs text-muted-foreground">of {money(h.investedNet ?? h.investedEstimate)}{h.investedNet == null ? " est." : ""}</div>}
                    {gain(h)}
                  </div>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-2xs text-muted-foreground">
                    <th className="px-5 py-2 font-medium">Scheme</th>
                    <th className="px-3 py-2 font-medium text-right">Units</th>
                    <th className="px-3 py-2 font-medium text-right">NAV</th>
                    <th className="px-3 py-2 font-medium text-right">Invested</th>
                    <th className="px-3 py-2 font-medium text-right">Value</th>
                    <th className="px-5 py-2 font-medium text-right">Gain</th>
                  </tr>
                </thead>
                <tbody>
                  {holdings.map((h, i) => {
                    const invested = h.investedNet ?? h.investedEstimate;
                    return (
                      <tr key={`${h.folioId ?? h.folioNumber}:${h.schemeCode ?? h.schemeName}:${i}`} className="border-t align-top">
                        <td className="px-5 py-2.5 min-w-[14rem]">
                          <div className="font-medium">{h.schemeName ?? "Scheme"}</div>
                          <div className="text-2xs text-muted-foreground">{about(h)}</div>
                          <FundChips tags={tags[i]} hasGoals={goals.length > 0} />
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{units(h.netUnits)}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                          {h.latestNav != null ? h.latestNav.toFixed(4) : "—"}
                          {h.navDate && <div className="text-2xs text-muted-foreground">{formatDate(h.navDate, "dayMonth")}</div>}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{money(invested)}{h.investedNet == null && h.investedEstimate != null && <div className="text-2xs text-muted-foreground">est.</div>}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums font-medium">{money(h.currentValue)}</td>
                        <td className="whitespace-nowrap px-5 py-2.5 text-right tabular-nums">{gain(h)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}
        </CardBody>
      </Card>

      {(categories.length > 1 || amcs.length > 1) && (
        <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
          {categories.length > 1 && <ShareCard title="By category" rows={categories} />}
          {amcs.length > 1 && <ShareCard title="By fund house" rows={amcs} />}
        </div>
      )}

      <Card>
        <div id="sips" />
        <CardHeader title="SIPs" />
        <CardBody padded={false}>
          {sips.length === 0 ? <InlineEmpty message="No SIP on record." /> : (
            <ul className="divide-y">
              {sips.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium truncate">{s.schemeName}</div>
                    <div className="text-2xs text-muted-foreground">{[humanise(s.frequency), s.sipDate ? `on day ${s.sipDate}` : null, s.folioNumber ? `folio ${s.folioNumber}` : null, s.endDate ? `till ${formatDate(s.endDate, "monthYear")}` : null].filter(Boolean).join(" · ")}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="tabular-nums">{money(s.amount)}</div>
                    {s.status === "active" ? <div className="text-2xs text-muted-foreground">{s.nextOn ? `Next ${formatDate(s.nextOn, "dayMonth")}` : "Active"}</div> : <Badge tone="warning">{humanise(s.status)}</Badge>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      {policies.length > 0 && (
        <Card>
          <CardHeader title="Insurance" subtitle="Distributed by the firm under its own insurance registration." />
          <CardBody padded={false}>
            <ul className="divide-y">
              {policies.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium truncate">{p.planName ?? p.insurer ?? "Policy"}</div>
                    <div className="text-2xs text-muted-foreground">{[p.insurer, p.policyType ? humanise(p.policyType) : null, p.policyNumber ? `No. ${p.policyNumber}` : null, p.sumAssured ? `Cover ${money(p.sumAssured)}` : null].filter(Boolean).join(" · ")}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="tabular-nums">{money(p.premium)}<span className="text-2xs text-muted-foreground"> /yr</span></div>
                    <div className="text-2xs text-muted-foreground">{p.nextDue ? `Due ${formatDate(p.nextDue)}` : humanise(p.status)}</div>
                  </div>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}

      {fds.length > 0 && (
        <Card>
          <CardHeader title="Fixed deposits" />
          <CardBody padded={false}>
            <ul className="divide-y">
              {fds.map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium truncate">{f.issuer}</div>
                    <div className="text-2xs text-muted-foreground">{[f.rate != null ? `${f.rate}%` : null, f.payout ? humanise(f.payout) : null, f.depositDate ? `from ${formatDate(f.depositDate)}` : null].filter(Boolean).join(" · ")}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="tabular-nums">{money(f.principal)}</div>
                    <div className="text-2xs text-muted-foreground">{f.maturityDate ? `Matures ${formatDate(f.maturityDate)}${f.maturityAmount ? ` · ${money(f.maturityAmount)}` : ""}` : humanise(f.status)}</div>
                  </div>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}
    </>
  );
}
