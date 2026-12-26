/**
 * Catalogs for list pages that are not segment / workflow subjects — they
 * exist so the Advanced filter popover (components/filter/AdvancedFilterButton)
 * can filter those lists. One file per subject; registered into CATALOGS by
 * catalog.ts. Field SQL uses the catalog's own alias (never the page's).
 */

import type { SubjectCatalog } from "../catalog";
import { familyCatalog } from "./family";
import { discoveryCatalog } from "./discovery";
import { financialPlanCatalog } from "./financial-plan";
import { proposalCatalog } from "./proposal";
import { opportunityCatalog } from "./opportunity";
import { activityCatalog } from "./activity";
import { communicationCatalog } from "./communication";
import { campaignCatalog } from "./campaign";
import { reconciliationExceptionCatalog } from "./reconciliation-exception";
import { schemeCatalog } from "./scheme";
import { agencyCatalog } from "./agency";
import { trainingCatalog } from "./training";
import { leaveApplicationCatalog } from "./leave-application";
import { fixedDepositCatalog } from "./fixed-deposit";
import { expectedInflowCatalog } from "./expected-inflow";
import { templateCatalog } from "./template";

export const LIST_PAGE_CATALOGS: Record<string, SubjectCatalog> = {
  family: familyCatalog,
  agency: agencyCatalog,
  training: trainingCatalog,
  discovery: discoveryCatalog,
  financial_plan: financialPlanCatalog,
  proposal: proposalCatalog,
  opportunity: opportunityCatalog,
  activity: activityCatalog,
  communication: communicationCatalog,
  campaign: campaignCatalog,
  reconciliation_exception: reconciliationExceptionCatalog,
  scheme: schemeCatalog,
  leave_application: leaveApplicationCatalog,
  fixed_deposit: fixedDepositCatalog,
  expected_inflow: expectedInflowCatalog,
  template: templateCatalog,
};
