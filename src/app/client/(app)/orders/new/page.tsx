import Link from "next/link";
import { redirect } from "next/navigation";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { forViewed } from "@/lib/client-portal/context";
import { mayEditFor } from "@/lib/client-portal/core";
import { loadClientNse } from "@/lib/client-portal/nse";
import { CLIENT_NSE_KINDS, type ClientNseKind } from "@/lib/client-portal/nse-core";
import { indiaTodayIso } from "@/lib/nse/payloads";
import { PageTitle } from "@/components/client-portal/bits";
import { ClientOrderForm } from "@/components/client-portal/ClientNseOrders";

export const dynamic = "force-dynamic";

/** Place an order on NSE from the client login: invest once, start a SIP, withdraw. */
export default async function NewClientOrder({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const sp = await searchParams;
  const d = await forViewed(async (tx, id, ctx) => {
    const self = ctx.session.members.find((m) => m.id === ctx.session.investorId);
    return loadClientNse(tx, ctx.session.tenantId, id, mayEditFor(ctx.session.investorId, ctx.session.viewing, self), ctx.firm.name);
  });
  if (!d.open || !d.hasUcc || !d.mayAct) redirect("/client/orders");
  const start = (CLIENT_NSE_KINDS as readonly string[]).includes(sp.kind ?? "") ? (sp.kind as ClientNseKind) : d.settings.kinds[0];
  return (
    <>
      <PageTitle action={<Link href="/client/orders" className="text-sm text-primary hover:underline">Orders</Link>}>New order</PageTitle>
      <Card>
        <CardHeader title="Through NSE MF Invest" subtitle="You approve every order on NSE's own page with a one-time password." />
        <CardBody>
          <ClientOrderForm
            kinds={d.settings.kinds}
            startKind={start}
            mandates={d.mandates}
            holdings={d.holdings}
            risk={d.risk}
            firmName={d.firmName}
            maxAmount={d.settings.maxAmount}
            physical={d.physical}
            today={indiaTodayIso()}
          />
        </CardBody>
      </Card>
    </>
  );
}
