import { Card, CardBody } from "@/components/ui/Card";
import { portalContext } from "@/lib/client-portal/context";
import { PageTitle } from "@/components/client-portal/bits";

export const dynamic = "force-dynamic";

export default async function ClientDisclosures() {
  const { firm } = await portalContext();
  const arn = firm.arn ? (firm.arn.toUpperCase().startsWith("ARN") ? firm.arn : `ARN-${firm.arn}`) : null;
  return (
    <>
      <PageTitle>Disclosures</PageTitle>
      <Card>
        <CardBody className="pt-5 space-y-3 text-sm leading-relaxed">
          <p><strong>{firm.legalName ?? firm.name}</strong> is an AMFI-registered Mutual Fund Distributor{arn ? ` (${arn}${firm.euin ? `, EUIN ${firm.euin}` : ""})` : ""}. We are not a SEBI-registered investment adviser.</p>
          <p>Your mutual fund investments through us are in Regular Plans. The fund houses pay us a commission on them, which is included in each scheme's expense ratio. Ask your relationship manager for the commission rates we receive on any scheme, including competing schemes.</p>
          <p>We distribute only the schemes of the fund houses we are empanelled with. Other products may suit you too, and you are free to consider them.</p>
          <p>Insurance, fixed deposits and other products shown here are not mutual funds. They are offered under their own registrations and are not covered by AMFI or SEBI's mutual fund rules.</p>
          <p>Values on this site come from the statements the registrars (CAMS and KFintech) send us and the NAVs published by AMFI. The fund house's own account statement is the record of your holdings.</p>
          <p>Mutual fund investments are subject to market risks. Read all scheme related documents carefully. Past performance is not a guarantee of future returns. Goal figures are illustrations based on the assumptions shown, not promises.</p>
          <p>To raise a complaint, use Requests. If it is not resolved, you may approach the fund house, SEBI SCORES (scores.sebi.gov.in) or SEBI's SMART ODR (smartodr.in).</p>
        </CardBody>
      </Card>
    </>
  );
}
