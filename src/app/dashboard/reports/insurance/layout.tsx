import { notFound } from "next/navigation";
import { loadTenantLicense } from "@/lib/auth/license";
import { requirePageSession } from "@/lib/auth/session";

/** Insurance Reports open only for a firm with the switch "insuranceReports". */
export default async function InsuranceReportsLayout({ children }: { children: React.ReactNode }) {
  const session = await requirePageSession();
  const { featureFlags } = await loadTenantLicense(session.tenantId, session.roles);
  if (featureFlags?.insuranceReports !== true) notFound();
  return <>{children}</>;
}
