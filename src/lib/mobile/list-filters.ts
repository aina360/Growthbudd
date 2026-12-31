/**
 * The web lists' "every field" filters, as data for the app: the same
 * definitions the Leads and Clients pages draw (lib/leads/field-filters,
 * lib/investors/field-filters), so a filter added there appears in the app
 * without an app release. The pick lists hold only what the viewer's own book
 * holds; the app's list APIs read the same params.
 */

import { asc, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { customFieldDefs } from "@/db/schema";
import type { CompactFilter } from "@/components/common/CompactFilterBar";
import { isFieldAllowed } from "@/lib/auth/field-gate";
import type { LicenseState } from "@/lib/auth/license";
import { investorScopeSql, requireInvestorView } from "@/lib/investors/access";
import { investorFieldFilterDefs, loadInvestorFilterOptions } from "@/lib/investors/field-filters";
import { seesAmounts } from "@/lib/auth/money-access";
import { leadScopeSql } from "@/lib/leads/access";
import { leadFieldFilterDefs, loadLeadFilterOptions } from "@/lib/leads/field-filters";
import { INSURANCE_LEADS_FLAG } from "@/lib/insurance/leads/core";

export type LeadFilterFieldDef = { key: string; label: string; type: string; options: string[] | null };

export async function fieldDefs(tx: Tx, tenantId: string, entity: "lead" | "investor"): Promise<LeadFilterFieldDef[]> {
  return tx
    .select({ key: customFieldDefs.key, label: customFieldDefs.label, type: customFieldDefs.type, options: customFieldDefs.options })
    .from(customFieldDefs)
    .where(sql`${customFieldDefs.tenantId} = ${tenantId}::uuid AND ${customFieldDefs.entity} = ${entity}`)
    .orderBy(asc(customFieldDefs.sortOrder), asc(customFieldDefs.label));
}

export async function listFilterDefs(tx: Tx, session: SessionUser, list: "leads" | "clients", license: LicenseState | null): Promise<CompactFilter[]> {
  if (list === "leads") {
    const book = sql`leads.tenant_id = ${session.tenantId}::uuid AND leads.lost_reason IS DISTINCT FROM '__deleted__' AND ${leadScopeSql(session, "leads")}`;
    return leadFieldFilterDefs(await loadLeadFilterOptions(tx, session.tenantId, book), await fieldDefs(tx, session.tenantId, "lead"), license?.featureFlags?.[INSURANCE_LEADS_FLAG] === true);
  }
  requireInvestorView(session);
  const book = sql`investors.tenant_id = ${session.tenantId}::uuid AND investors.deleted_at IS NULL AND investors.merged_into_id IS NULL AND ${await investorScopeSql(tx, session, "investors")}`;
  return investorFieldFilterDefs(
    await loadInvestorFilterOptions(tx, session.tenantId, book),
    await fieldDefs(tx, session.tenantId, "investor"),
    (f) => (f !== "active_sip_amount" || seesAmounts(session)) && isFieldAllowed(license, "investor", f),
  );
}
