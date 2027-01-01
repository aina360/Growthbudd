/** Letterhead — the name, logo, contacts and notes on the insurance PDFs (flag "insuranceRfq"). Owner only. */

import { notFound } from "next/navigation";
import { Stamp } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { loadLetterhead } from "@/lib/insurance/pdf/letterhead-server";
import { rfqEnabled, scope } from "@/lib/insurance/rfq/service";
import { QUOTATIONS_HREF } from "@/lib/nav/short-menu";
import { LetterheadForm } from "@/components/insurance/LetterheadForm";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";

export const dynamic = "force-dynamic";

export default async function LetterheadPage() {
  const session = await requireSession();
  if (!session.roles.includes("owner") || !(await rfqEnabled(session))) notFound();
  const head = await withTenant(session.tenantId, (tx) => loadLetterhead(tx, session.tenantId), scope(session));
  return (
    <div className="max-w-4xl space-y-5">
      <PageHeaderCard title={<><Stamp className="size-6 text-muted-foreground" aria-hidden /> PDF letterhead</>} breadcrumb={[{ label: "Insurance", href: "/dashboard/insurance" }, { label: "Quotations", href: QUOTATIONS_HREF }, { label: "PDF letterhead" }]} />
      <LetterheadForm start={head} />
    </div>
  );
}
