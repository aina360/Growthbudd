import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { Hourglass } from "lucide-react";
import { withTenant } from "@/db/client";
import { tenants, users } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { EvaluationApp } from "@/components/evaluation/EvaluationApp";

export const dynamic = "force-dynamic";

/** Evaluation (Team): checks on your own practice. Owner and branch head. */
export default async function EvaluationPage() {
  const session = await requireSession();
  if (!session.roles.some((r) => r === "owner" || r === "branch_head")) redirect("/dashboard");

  const { arn, phone, firm } = await withTenant(session.tenantId, async (tx) => {
    const t = (await tx.select({ arn: tenants.arn, legalName: tenants.legalName, displayName: tenants.displayName }).from(tenants).where(eq(tenants.id, session.tenantId)).limit(1))[0];
    const u = (await tx.select({ phone: users.phone }).from(users).where(eq(users.id, session.userId)).limit(1))[0];
    return { arn: t?.arn ?? "", phone: u?.phone ?? "", firm: t?.legalName ?? t?.displayName ?? "" };
  });

  return (
    <div className="space-y-5">
      <PageHeaderCard
        title={<><Hourglass className="size-6 text-muted-foreground" /> Evaluation</>}
        subtitle="Checks on your own practice: what your hour is worth, the team your goal needs, and how automatic your practice is."
      />
      <EvaluationApp initial={{ name: session.name ?? "", arn, mobile: phone }} firmName={firm} />
    </div>
  );
}
