import Link from "next/link";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { InlineEmpty } from "@/components/common/EmptyState";
import { formatDate } from "@/lib/format";
import { forViewed } from "@/lib/client-portal/context";
import { loadAccountStatement } from "@/lib/finance/account-statement";
import { PageTitle, money } from "@/components/client-portal/bits";

export const dynamic = "force-dynamic";

const PERIODS = [
  { key: "3m", label: "3 months", months: 3 },
  { key: "1y", label: "1 year", months: 12 },
  { key: "3y", label: "3 years", months: 36 },
  { key: "all", label: "All", months: 600 },
];

export default async function ClientTransactions({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  const sp = await searchParams;
  const period = PERIODS.find((x) => x.key === sp.p) ?? PERIODS[1];
  const now = new Date();
  const to = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
  const fromD = new Date(now); fromD.setMonth(fromD.getMonth() - period.months);
  const from = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(fromD);
  const st = await forViewed((tx, id) => loadAccountStatement(tx, id, from, to));
  const groups = st.groups.filter((g) => g.lines.some((l) => l.type !== "opening_balance"));

  return (
    <>
      <PageTitle>Transactions</PageTitle>
      <div className="dash-seg w-fit">
        {PERIODS.map((x) => (
          <Link key={x.key} href={`/client/transactions?p=${x.key}`} aria-current={x.key === period.key ? "page" : undefined} className="dash-seg-item">{x.label}</Link>
        ))}
      </div>
      {groups.length === 0 ? <Card><CardBody><InlineEmpty message="No transactions in this period." /></CardBody></Card> : groups.map((g, gi) => (
        <Card key={`${g.folioNumber}:${g.schemeCode ?? g.schemeName}:${gi}`}>
          <CardHeader title={g.schemeName} subtitle={[g.amcName, g.folioNumber ? `Folio ${g.folioNumber}` : null].filter(Boolean).join(" · ")} />
          <CardBody padded={false}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-2xs text-muted-foreground">
                  <th className="px-5 py-2 font-medium">Date</th><th className="px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 font-medium text-right">Amount</th><th className="px-3 py-2 font-medium text-right">NAV</th>
                  <th className="px-3 py-2 font-medium text-right">Units</th><th className="px-5 py-2 font-medium text-right">Balance</th>
                </tr></thead>
                <tbody>
                  {g.lines.filter((l) => l.type !== "opening_balance").map((l, i) => (
                    <tr key={i} className="border-t">
                      <td className="px-5 py-2 whitespace-nowrap">{formatDate(l.date)}</td>
                      <td className="px-3 py-2">{l.description}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(l.amount)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{l.nav != null ? l.nav.toFixed(4) : "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{l.units.toLocaleString("en-IN", { maximumFractionDigits: 3 })}</td>
                      <td className="px-5 py-2 text-right tabular-nums">{l.balance.toLocaleString("en-IN", { maximumFractionDigits: 3 })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>
      ))}
    </>
  );
}
