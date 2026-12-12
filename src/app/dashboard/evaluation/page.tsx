import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { Hourglass } from "lucide-react";
import { withTenant } from "@/db/client";
import { tenants, users } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { EvaluationApp } from "@/components/evaluation/EvaluationApp";

export const dynamic = "force-dynamic";

/** Evaluation (Team): two checks on your own practice. Owner and branch head. */
export default async function EvaluationPage() {
  const session = await requireSession();
  if (!session.roles.some((r) => r === "owner" || r === "branch_head")) redirect("/dashboard");

  const { arn, phone } = await withTenant(session.tenantId, async (tx) => {
    const t = (await tx.select({ arn: tenants.arn }).from(tenants).where(eq(tenants.id, session.tenantId)).limit(1))[0];
    const u = (await tx.select({ phone: users.phone }).from(users).where(eq(users.id, session.userId)).limit(1))[0];
    return { arn: t?.arn ?? "", phone: u?.phone ?? "" };
  });

  return (
    <div className="space-y-5">
      <PageHeaderCard
        title={<><Hourglass className="size-6 text-muted-foreground" /> Evaluation</>}
        subtitle="Two quick checks on your own practice: what your hour is worth, and the team your goal needs."
      />
      <EvaluationApp initial={{ name: session.name ?? "", arn, mobile: phone }} />
    </div>
  );
}
