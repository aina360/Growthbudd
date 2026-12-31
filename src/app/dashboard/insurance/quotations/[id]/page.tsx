/** Edits a direct quotation that has not gone to the client. The id is the opportunity's. */

import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { loadRfq, mayRaiseRfq, people, quotableOpportunity, scope } from "@/lib/insurance/rfq/service";
import { insuranceJourneyFor, journeyOf } from "@/lib/opportunities/stages";
import { QUOTATIONS_HREF } from "@/lib/nav/short-menu";
import { DirectQuotationForm } from "@/components/insurance/rfq/DirectQuotationForm";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";

export const dynamic = "force-dynamic";

export default async function EditQuotationPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession(), { id } = await params;
  if (!z.string().uuid().safeParse(id).success || !(await mayRaiseRfq(session))) notFound();
  const d = await withTenant(session.tenantId, async (tx) => {
    const opp = await quotableOpportunity(tx, session, id, false);
    return { opp, rfq: await loadRfq(tx, session.tenantId, id), who: await people(tx, session, opp.investorId) };
  }, scope(session));
  if (!d.rfq?.direct || d.opp.status !== "open" || d.rfq.sharedAt) redirect(`/dashboard/opportunities/${id}`);
  const title = `Edit ${d.rfq.rfqNo}`;
  return (
    <div className="max-w-6xl space-y-4">
      <PageHeaderCard title={<>{title} <span className="font-normal text-muted-foreground">— {d.who.client}</span></>} breadcrumb={[{ label: "Insurance", href: "/dashboard/insurance" }, { label: "Quotations", href: QUOTATIONS_HREF }, { label: title }]} />
      <DirectQuotationForm saved={{ opportunityId: id, rfq: d.rfq, client: { id: d.opp.investorId, name: d.who.client }, journey: journeyOf(d.opp) ?? insuranceJourneyFor(d.opp.product) }} />
    </div>
  );
}
