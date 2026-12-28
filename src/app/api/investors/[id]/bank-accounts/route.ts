/**
 * GET /api/investors/[id]/bank-accounts — the banks on a client's profile, as
 * labels for the "Preferred bank" box of the New task form and Business Entry
 * (lib/investors/bank-choice). Same access as opening the client; a firm without
 * the switch gets 404, and a licence that hides bank details gets an empty list.
 *
 *   200 { banks: string[] }
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { investors } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { isFieldAllowed } from "@/lib/auth/field-gate";
import { loadTenantLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { loadViewableInvestor } from "@/lib/investors/access";
import { ENTRY_BANK_FLAG, PREFERRED_BANK_FLAG, bankChoices, profileBankChoices } from "@/lib/investors/bank-choice";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_FOUND = () => NextResponse.json({ error: "not found" }, { status: 404 });

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await params;
    if (!UUID_RE.test(id)) return NOT_FOUND();
    const license = await loadTenantLicense(session.tenantId, session.roles);
    if (license.featureFlags?.[PREFERRED_BANK_FLAG] !== true && license.featureFlags?.[ENTRY_BANK_FLAG] !== true) return NOT_FOUND();
    const mayShow = isFieldAllowed(license, "investor", "bank_account_number_masked") || isFieldAllowed(license, "investor", "bank");
    const banks = await withTenant(
      session.tenantId,
      async (tx) => {
        if (!(await loadViewableInvestor(tx, session, id))) return null;
        if (!mayShow) return [];
        const [row] = await tx
          .select({ accounts: investors.bankAccounts, bankName: investors.bankName, accountMasked: investors.bankAccountNumberMasked, ifsc: investors.bankIfsc })
          .from(investors)
          .where(and(eq(investors.tenantId, session.tenantId), eq(investors.id, id)));
        return license.featureFlags?.[PREFERRED_BANK_FLAG] === true ? profileBankChoices(row) : bankChoices(row?.accounts);
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles },
    );
    if (!banks) return NOT_FOUND();
    return NextResponse.json({ banks });
  } catch (err) {
    return handleApiError(err);
  }
}
