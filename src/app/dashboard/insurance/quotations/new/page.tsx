/** Direct quotation: the client and each insurer's premium, with no RFQ (flag "insuranceRfq"). */

import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { mayRaiseRfq } from "@/lib/insurance/rfq/service";
import { QUOTATIONS_HREF } from "@/lib/nav/short-menu";
import { DirectQuotationForm } from "@/components/insurance/rfq/DirectQuotationForm";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";

export const dynamic = "force-dynamic";

export default async function NewQuotationPage() {
  const session = await requireSession();
  if (!(await mayRaiseRfq(session))) notFound();
  return (
    <div className="max-w-6xl space-y-4">
      <PageHeaderCard title="Direct quotation" breadcrumb={[{ label: "Insurance", href: "/dashboard/insurance" }, { label: "Quotations", href: QUOTATIONS_HREF }, { label: "Direct quotation" }]} />
      <DirectQuotationForm me={{ id: session.userId, name: session.name ?? "Me" }} />
    </div>
  );
}
