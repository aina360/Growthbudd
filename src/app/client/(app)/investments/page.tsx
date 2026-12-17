import Link from "next/link";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { InlineEmpty } from "@/components/common/EmptyState";
import { formatDate, humanise } from "@/lib/format";
import { forViewed } from "@/lib/client-portal/context";
import { asOnLabel } from "@/lib/client-portal/core";
import { loadFds, loadPolicies, loadSips, loadValuation } from "@/lib/client-portal/data";
import { PageTitle, money, pct } from "@/components/client-portal/bits";

export const dynamic = "force-dynamic";

const units = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 3 });

export default async function ClientInvestments() {
  const { v, sips, policies, fds } = await forViewed(async (tx, id) => {
    const v = await loadValuation(tx, id);
    const sips = await loadSips(tx, id);
    const policies = await loadPolicies(tx, id);
    const fds = await loadFds(tx, id);
    return { v, sips, policies, fds };
  });
  const holdings = v.holdings.filter((h) => h.netUnits > 0.0005).sort((a, b) => (b.currentValue ?? 0) - (a.currentValue ?? 0));
  const byAmc = new Map<string, number>();
  for (const h of holdings) byAmc.set(h.amcName ?? "Other", (byAmc.get(h.amcName ?? "Other") ?? 0) + (h.currentValue ?? 0));
  const amcs = [...byAmc.entries()].sort((a, b) => b[1] - a[1]);
  const total = holdings.reduce((s, h) => s + (h.currentValue ?? 0), 0);
  const asOn = asOnLabel(v.asOf);

  return (
    <>
      <PageTitle action={<Link href="/client/transactions" className="text-sm text-primary hover:underline">Transactions</Link>}>Investments</PageTitle>

      <Card>
        <CardHeader title="Mutual funds" subtitle={holdings.some((h) => h.currentValue != null) ? `${money(total)}${asOn ? ` · as on ${asOn}` : ""}` : undefined} />
        <CardBody padded={false}>
          {holdings.length === 0 ? <InlineEmpty message="No mutual fund holdings on record." /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-2xs text-muted-foreground">
                    <th className="px-5 py-2 font-medium">Scheme</th>
                    <th className="px-3 py-2 font-medium text-right">Units</th>
                    <th className="px-3 py-2 font-medium text-right">NAV</th>
                    <th className="px-3 py-2 font-medium text-right">Invested</th>
                    <th className="px-3 py-2 font-medium text-right">Value</th>
                    <th className="px-5 py-2 font-medium text-right">Gain · XIRR</th>
                  </tr>
                </thead>
                <tbody>
                  {holdings.map((h, i) => {
                    const invested = h.investedNet ?? h.investedEstimate;
                    return (
                      <tr key={`${h.folioId ?? h.folioNumber}:${h.schemeCode ?? h.schemeName}:${i}`} className="border-t align-top">
                        <td className="px-5 py-2.5 min-w-[14rem]">
                          <div className="font-medium">{h.schemeName ?? "Scheme"}</div>
                          <div className="text-2xs text-muted-foreground">{[h.amcName, h.folioNumbers.length ? `Folio ${h.folioNumbers.join(", ")}` : null].filter(Boolean).join(" · ")}</div>
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{units(h.netUnits)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">
                          {h.latestNav != null ? h.latestNav.toFixed(4) : "—"}
                          {h.navDate && <div className="text-2xs text-muted-foreground">{formatDate(h.navDate, "dayMonth")}</div>}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{money(invested)}{h.investedNet == null && h.investedEstimate != null && <div className="text-2xs text-muted-foreground">est.</div>}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums font-medium">{money(h.currentValue)}</td>
                        <td className="px-5 py-2.5 text-right tabular-nums">
                          <span className={h.gain == null ? "" : h.gain >= 0 ? "text-success" : "text-destructive"}>{money(h.gain)}</span>
                          <div className="text-2xs text-muted-foreground">{pct(h.xirr)}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {amcs.length > 1 && (
        <Card>
          <CardHeader title="By fund house" />
          <CardBody className="space-y-2">
            {amcs.map(([amc, val]) => (
              <div key={amc} className="space-y-1">
                <div className="flex justify-between text-sm"><span className="truncate">{amc}</span><span className="tabular-nums">{money(val)} · {total > 0 ? ((val / total) * 100).toFixed(1) : "0"}%</span></div>
                <div className="h-1.5 rounded-full bg-secondary overflow-hidden"><div className="h-full bg-primary" style={{ width: `${total > 0 ? (val / total) * 100 : 0}%` }} /></div>
              </div>
            ))}
          </CardBody>
        </Card>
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
