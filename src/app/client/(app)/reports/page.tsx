import Link from "next/link";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { buttonClass } from "@/components/ui/button-class";
import { DownloadButton, OpenDocButton } from "@/components/common/SecureLinkButtons";
import { currentFyStartYear } from "@/lib/tax/realized-gains";
import { finishedMonths, istToday, monthEndOf } from "@/lib/finance/month-end-dates";
import { addDays } from "@/lib/fund-research/nav";
import { forViewed } from "@/lib/client-portal/context";
import { loadGoals, loadSips, loadValuation } from "@/lib/client-portal/data";
import { loadNavFacts } from "@/lib/client-portal/portfolio";
import { isElss } from "@/lib/client-portal/portfolio-core";
import { firstDay, loadTransfers, taxSavingSection } from "@/lib/client-portal/reports";
import { PageTitle } from "@/components/client-portal/bits";
import { PastDateReport } from "@/components/client-portal/PastDateReport";

export const dynamic = "force-dynamic";

const fyName = (fy: number) => `FY ${fy}-${String(fy + 1).slice(-2)}`;

function Row({ title, detail, children }: { title: string; detail?: string; children: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
      <div className="min-w-0">
        <div className="font-medium text-sm">{title}</div>
        {detail && <div className="text-2xs text-muted-foreground">{detail}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </li>
  );
}

function Pdf({ url }: { url: string }) {
  return (
    <>
      <OpenDocButton url={url} className={buttonClass("secondary", "sm")}>View</OpenDocButton>
      <DownloadButton url={`${url}${url.includes("?") ? "&" : "?"}download=1`} className={buttonClass("ghost", "sm")}>Download</DownloadButton>
    </>
  );
}

export default async function ClientReports({ searchParams }: { searchParams: Promise<{ fy?: string }> }) {
  // Only the reports this client has something in: no dividend report to someone who never had a dividend.
  const { goals, has, from } = await forViewed(async (tx, id) => {
    const goals = await loadGoals(tx, id);
    const sips = await loadSips(tx, id);
    const transfers = await loadTransfers(tx, id);
    const v = await loadValuation(tx, id);
    const facts = await loadNavFacts(tx, v.holdings);
    return {
      goals, from: firstDay(v),
      has: {
        systematic: sips.length + transfers.length > 0,
        dividends: v.holdings.some((h) => h.moves?.some((m) => m.type.startsWith("dividend_"))),
        elss: v.holdings.some((h) => isElss(h.amfiCode ? facts.get(h.amfiCode)?.category : null, h.schemeName)),
      },
    };
  });
  const thisFy = currentFyStartYear();
  const years = [thisFy, thisFy - 1, thisFy - 2];
  const asked = Number((await searchParams).fy);
  const fy = years.includes(asked) ? asked : thisFy;
  const today = istToday();
  const yesterday = addDays(today, -1);
  const lastMonthEnd = monthEndOf(finishedMonths(today, 1)[0]);

  return (
    <>
      <PageTitle>Reports</PageTitle>
      <Card>
        <CardHeader title="Statements" />
        <CardBody padded={false}>
          <ul className="divide-y">
            <Row title="Portfolio valuation" detail="Every holding at the latest NAV, with cost and gain."><Pdf url="/api/client/reports/valuation" /></Row>
            {from && from <= yesterday && (
              <Row title="Portfolio on a past date" detail="What you held on a day you choose, and what it was worth.">
                <PastDateReport min={from} max={yesterday} start={from > lastMonthEnd ? yesterday : lastMonthEnd} />
              </Row>
            )}
            <Row title="Transaction statement" detail="Every purchase, SIP, redemption and switch by scheme."><Link href="/client/transactions" className={buttonClass("secondary", "sm")}>Open</Link></Row>
            {has.systematic && <Row title="SIP, STP and SWP" detail="Your regular investments, transfers and withdrawals in one list."><Pdf url="/api/client/reports/systematic" /></Row>}
          </ul>
        </CardBody>
      </Card>
      <Card>
        <CardHeader
          className="flex-wrap" title="For your tax return"
          action={(
            <div className="dash-seg">
              {years.map((y) => <Link key={y} href={`/client/reports?fy=${y}`} scroll={false} aria-current={y === fy ? "page" : undefined}>{fyName(y)}</Link>)}
            </div>
          )}
        />
        <CardBody padded={false}>
          <ul className="divide-y">
            <Row title="Capital gains" detail="Gains on what you sold, dividends, and what you still hold."><Pdf url={`/api/client/reports/tax?fy=${fy}`} /></Row>
            {has.elss && <Row title="Tax-saving funds (ELSS)" detail={`What you bought for ${taxSavingSection(fy)}, and when each lock-in ends.`}><Pdf url={`/api/client/reports/tax-saving?fy=${fy}`} /></Row>}
            {has.dividends && <Row title="Dividends (IDCW)" detail="Every dividend paid to you or reinvested, by scheme."><Pdf url={`/api/client/reports/dividends?fy=${fy}`} /></Row>}
          </ul>
        </CardBody>
      </Card>
      {goals.length > 0 && (
        <Card>
          <CardHeader title="Goals" />
          <CardBody padded={false}>
            <ul className="divide-y">
              {goals.map((g) => <Row key={g.id} title={g.name}><Pdf url={`/api/client/reports/goal/${g.id}`} /></Row>)}
            </ul>
          </CardBody>
        </Card>
      )}
      <p className="text-2xs text-muted-foreground">Based on the transactions your registrar (CAMS / KFintech) has sent us. Check with your tax adviser before filing; the registrar&apos;s own statement is the final word.</p>
    </>
  );
}
