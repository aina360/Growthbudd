/** The request on an opportunity, to edit or to raise. The id is the opportunity's. */

import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { startingType } from "@/lib/insurance/rfq/core";
import { insurerEmails, loadRfq, mayRaiseRfq, people, quotableOpportunity, scope } from "@/lib/insurance/rfq/service";
import { insuranceJourneyFor, journeyOf } from "@/lib/opportunities/stages";
import { QUOTATIONS_HREF, RFQ_HREF } from "@/lib/nav/short-menu";
import { RfqForm } from "@/components/insurance/rfq/RfqForm";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";

export const dynamic = "force-dynamic";

export default async function EditRfqPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession(), { id } = await params;
  if (!z.string().uuid().safeParse(id).success || !(await mayRaiseRfq(session))) notFound();
  const d = await withTenant(session.tenantId, async (tx) => {
    const opp = await quotableOpportunity(tx, session, id, false);
    return { opp, rfq: await loadRfq(tx, session.tenantId, id), emails: await insurerEmails(tx, session.tenantId), who: await people(tx, session, opp.investorId) };
  }, scope(session));
  if (d.opp.status !== "open") redirect(`/dashboard/opportunities/${id}`);
  if (d.rfq?.direct) redirect(`${QUOTATIONS_HREF}/${id}`);
  const title = d.rfq ? `Edit ${d.rfq.rfqNo}` : "Ask insurers for quotes";
  return (
    <div className="max-w-6xl space-y-4">
      <PageHeaderCard title={<>{title} <span className="font-normal text-muted-foreground">— {d.who.client}</span></>} breadcrumb={[{ label: "Insurance", href: "/dashboard/insurance" }, { label: "RFQs", href: RFQ_HREF }, { label: title }]} />
      <RfqForm rfq={d.rfq} opportunityId={id} client={{ id: d.opp.investorId, name: d.who.client }} journey={journeyOf(d.opp) ?? insuranceJourneyFor(d.opp.product)} startType={startingType(d.opp.product)} emails={d.emails} />
    </div>
  );
}
