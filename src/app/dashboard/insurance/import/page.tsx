import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { ImportWizard } from "@/components/imports/ImportWizard";
import { policyCareOn } from "@/lib/insurance/policy-care/service";
import { parseSegment, registerHref } from "@/lib/insurance/segment";

export const dynamic = "force-dynamic";

export default async function InsuranceImportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  requireCap(session.roles, "insurance.write", session.permissions);
  const care = await policyCareOn(session);
  return (
    <ImportWizard
      entityLabel="policies"
      // One sheet serves both sides: each row lands on the side of its policy type.
      backHref={registerHref(parseSegment((await searchParams).segment))}
      parseUrl="/api/insurance/import/parse"
      commitUrl="/api/insurance/import/commit"
      requiredOurFields={care ? ["insurer", "planName"] : ["clientPan", "insurer", "planName"]}
      requiredText={care ? "insurer, plan name, and the client's PAN or name" : undefined}
    />
  );
}
