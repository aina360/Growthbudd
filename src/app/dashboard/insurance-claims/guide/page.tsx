/** Claim guide — the steps of each route, the reply times, and each insurer's claims email and form (flag "insuranceClaimProcess"). */

import { notFound } from "next/navigation";
import { BookOpen } from "lucide-react";
import { ClaimGuideSettings } from "@/components/insurance/claims/ClaimGuideSettings";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { can } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { PAPERS, ROUTE_LABEL, ROUTES, STEPS } from "@/lib/insurance/claim-process/core";
import { claimProcessEnabled } from "@/lib/insurance/claim-process/service";

export const dynamic = "force-dynamic";

export default async function ClaimGuidePage() {
  const session = await requireSession();
  if (!(await claimProcessEnabled(session)) || !can(session.roles, "insurance.claims.view", session.permissions)) notFound();
  return (
    <div className="max-w-7xl space-y-5">
      <PageHeaderCard title={<><BookOpen className="size-6 text-muted-foreground" aria-hidden /> Claim guide</>} breadcrumb={[{ label: "Insurance Claims", href: "/dashboard/insurance-claims" }, { label: "Claim guide" }]} />
      <div className="grid items-start gap-4 lg:grid-cols-3">
        {ROUTES.map((r) => (
          <Card key={r}>
            <CardHeader title={ROUTE_LABEL[r]} />
            <CardBody>
              <ol className="list-decimal space-y-1.5 pl-5 text-sm">
                {STEPS[r].map((s) => <li key={s.key}>{s.label}{s.hint && <span className="block text-xs text-muted-foreground">{s.hint}</span>}</li>)}
              </ol>
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer font-medium text-primary">Papers needed ({PAPERS[r].length})</summary>
                <ul className="mt-2 list-disc space-y-1 pl-5">{PAPERS[r].map((p) => <li key={p.key}>{p.label}</li>)}</ul>
              </details>
            </CardBody>
          </Card>
        ))}
      </div>
      <ClaimGuideSettings />
    </div>
  );
}
