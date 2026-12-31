/** Direct quotation: the client and each insurer's premium, with no RFQ (flag "insuranceRfq"). ?investorId= starts from a client. */

import { notFound } from "next/navigation";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { loadViewableInvestor } from "@/lib/investors/access";
import { mayRaiseRfq } from "@/lib/insurance/rfq/service";
import { QUOTATIONS_HREF } from "@/lib/nav/short-menu";
import { DirectQuotationForm } from "@/components/insurance/rfq/DirectQuotationForm";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";

export const dynamic = "force-dynamic";

export default async function NewQuotationPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  if (!(await mayRaiseRfq(session))) notFound();
  const id = z.string().uuid().safeParse((await searchParams).investorId).data;
  const c = id ? await withTenant(session.tenantId, (tx) => loadViewableInvestor(tx, session, id), { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles }) : null;
  return (
    <div className="max-w-6xl space-y-4">
      <PageHeaderCard title="Direct quotation" breadcrumb={[{ label: "Insurance", href: "/dashboard/insurance" }, { label: "Quotations", href: QUOTATIONS_HREF }, { label: "Direct quotation" }]} />
      <DirectQuotationForm me={{ id: session.userId, name: session.name ?? "Me" }} client={c ? { kind: "investor", id: c.id, name: c.name, phone: c.phone, email: c.email } : undefined} />
    </div>
  );
}
