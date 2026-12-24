import { Card, CardBody } from "@/components/ui/Card";
import { portalContext } from "@/lib/client-portal/context";
import { PageTitle } from "@/components/client-portal/bits";
import { DisclosureText } from "@/components/client-portal/Chrome";

export const dynamic = "force-dynamic";

export default async function ClientDisclosures() {
  const { firm } = await portalContext();
  return (
    <>
      <PageTitle>Disclosures</PageTitle>
      <Card>
        <CardBody className="pt-5 space-y-3 text-sm leading-relaxed">
          <DisclosureText firm={firm} />
        </CardBody>
      </Card>
    </>
  );
}
