import Link from "next/link";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { buttonClass } from "@/components/ui/button-class";
import { DownloadButton, OpenDocButton } from "@/components/common/SecureLinkButtons";
import { currentFyStartYear } from "@/lib/tax/realized-gains";
import { forViewed } from "@/lib/client-portal/context";
import { loadGoals } from "@/lib/client-portal/data";
import { PageTitle } from "@/components/client-portal/bits";

export const dynamic = "force-dynamic";

const fyName = (fy: number) => `FY ${fy}-${String(fy + 1).slice(-2)}`;

function Row({ title, detail, children }: { title: string; detail?: string; children: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
      <div className="min-w-0">
        <div className="font-medium text-sm">{title}</div>
        {detail && <div className="text-2xs text-muted-foreground">{detail}</div>}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </li>
  );
}

export default async function ClientReports() {
  const goals = await forViewed((tx, id) => loadGoals(tx, id));
  const fy = currentFyStartYear();
  const years = [fy, fy - 1, fy - 2];
  const open = (url: string) => <OpenDocButton url={url} className={buttonClass("secondary", "sm")}>View</OpenDocButton>;
  const save = (url: string) => <DownloadButton url={`${url}${url.includes("?") ? "&" : "?"}download=1`} className={buttonClass("ghost", "sm")}>Download</DownloadButton>;

  return (
    <>
      <PageTitle>Reports</PageTitle>
      <Card>
        <CardHeader title="Statements" />
        <CardBody padded={false}>
          <ul className="divide-y">
            <Row title="Portfolio valuation" detail="Every holding at the latest NAV, with cost and gain.">{open("/api/client/reports/valuation")}{save("/api/client/reports/valuation")}</Row>
            <Row title="Transaction statement" detail="Every purchase, SIP, redemption and switch by scheme."><Link href="/client/transactions" className={buttonClass("secondary", "sm")}>Open</Link></Row>
          </ul>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Capital gains and tax" subtitle="Gains on what you sold, dividends, and what you still hold — for your tax return." />
        <CardBody padded={false}>
          <ul className="divide-y">
            {years.map((y) => (
              <Row key={y} title={fyName(y)} detail={y === fy ? "This financial year so far" : undefined}>
                {open(`/api/client/reports/tax?fy=${y}`)}{save(`/api/client/reports/tax?fy=${y}`)}
              </Row>
            ))}
          </ul>
        </CardBody>
      </Card>
      {goals.length > 0 && (
        <Card>
          <CardHeader title="Goals" />
          <CardBody padded={false}>
            <ul className="divide-y">
              {goals.map((g) => <Row key={g.id} title={g.name}>{open(`/api/client/reports/goal/${g.id}`)}{save(`/api/client/reports/goal/${g.id}`)}</Row>)}
            </ul>
          </CardBody>
        </Card>
      )}
      <p className="text-2xs text-muted-foreground">Based on the transactions your registrar (CAMS / KFintech) has sent us. Check with your tax adviser before filing; the registrar's own statement is the final word.</p>
    </>
  );
}
