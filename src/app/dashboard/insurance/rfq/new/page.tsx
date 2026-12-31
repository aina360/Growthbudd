/** New RFQ (flag "insuranceRfq"). ?policyId=&nature= starts from a policy, ?investorId= from a client. */

import { notFound } from "next/navigation";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { NATURES, type RfqNature } from "@/lib/insurance/rfq/core";
import { startFromPolicy } from "@/lib/insurance/rfq/create";
import { insurerEmails, mayRaiseRfq, scope } from "@/lib/insurance/rfq/service";
import { loadViewableInvestor } from "@/lib/investors/access";
import { RFQ_HREF } from "@/lib/nav/short-menu";
import { RfqForm } from "@/components/insurance/rfq/RfqForm";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";

export const dynamic = "force-dynamic";
const isId = (v: string | undefined): v is string => z.string().uuid().safeParse(v).success;

export default async function NewRfqPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  if (!(await mayRaiseRfq(session))) notFound();
  const sp = await searchParams;
  const nature = (NATURES.find(([k]) => k === sp.nature)?.[0] ?? "renewal") as RfqNature;
  const { emails, start, client } = await withTenant(session.tenantId, async (tx) => {
    const c = isId(sp.investorId) ? await loadViewableInvestor(tx, session, sp.investorId) : null;
    return { emails: await insurerEmails(tx, session.tenantId), start: isId(sp.policyId) ? await startFromPolicy(tx, session, sp.policyId, nature) : null, client: c ? { id: c.id, name: c.name } : undefined };
  }, scope(session));
  return (
    <div className="max-w-6xl space-y-4">
      <PageHeaderCard title="New RFQ" breadcrumb={[{ label: "Insurance", href: "/dashboard/insurance" }, { label: "RFQs", href: RFQ_HREF }, { label: "New RFQ" }]} />
      <RfqForm rfq={null} emails={emails} me={{ id: session.userId, name: session.name ?? "Me" }} client={client} prefill={start ? { start, nature } : undefined} />
    </div>
  );
}
