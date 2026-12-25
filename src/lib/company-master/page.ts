/**
 * The gate every Company Master page opens with. Called in each page, not in a
 * layout: Next renders a page alongside its layout, so a layout check alone
 * would not stop the page from loading its data.
 */

import { notFound } from "next/navigation";
import { requirePageSession } from "@/lib/auth/session";
import { canEditCompanies, companyMasterEnabled } from "./access";

export async function requireCompanyPage() {
  const session = await requirePageSession();
  if (!(await companyMasterEnabled(session))) notFound();
  return {
    session,
    canEdit: canEditCompanies(session),
    context: { userId: session.userId, branchId: session.branchId, roles: session.roles },
  };
}
