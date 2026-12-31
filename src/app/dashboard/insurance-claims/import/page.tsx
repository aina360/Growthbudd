import { notFound } from "next/navigation";
import { ImportWizard } from "@/components/imports/ImportWizard";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { CLAIM_IMPORT_ROWS } from "@/lib/insurance/claim-process/import-core";
import { claimProcessEnabled } from "@/lib/insurance/claim-process/service";
import { parseSegment, withSegment } from "@/lib/insurance/segment";

export const dynamic = "force-dynamic";

export default async function ImportClaimsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  requireCap(session.roles, "insurance.claims.write", session.permissions);
  if (!(await claimProcessEnabled(session))) notFound();
  return (
    <ImportWizard
      entityLabel="claims"
      backHref={withSegment("/dashboard/insurance-claims", parseSegment((await searchParams).segment))}
      parseUrl="/api/insurance-claims/import/parse"
      commitUrl="/api/insurance-claims/import/commit"
      requiredOurFields={["client_name"]}
      requiredText="the insured name"
      maxRows={CLAIM_IMPORT_ROWS}
    />
  );
}
