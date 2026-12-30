/**
 * Widget key → implementation. SERVER-ONLY. The client-safe metadata for the
 * same keys (title, sizes, supported filters) is lib/dashboards/system/catalog.ts;
 * a key in one must be in the other (tests/dashboard-platform.test.ts).
 */

import { MONEY_WIDGETS, seesAmounts } from "@/lib/auth/money-access";
import { can } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/session";
import type { WidgetImpl } from "./types";
import { businessWidgets } from "./widgets/business";
import { workWidgets } from "./widgets/work";
import { leadWidgets } from "./widgets/leads";
import { insuranceComplianceWidgets } from "./widgets/insurance-compliance";
import { practiceWidgets } from "./widgets/practice";
import { sheetWidgets } from "./widgets/sheet";
import { opportunityWidgets } from "./widgets/opportunities";
import { ownerDependencyWidgets } from "./widgets/owner-dependency";
import { pipelineWidgets } from "./widgets/pipelines";
import { clientActivityWidgets } from "./widgets/client-activity";

const CLAIM_WIDGETS = new Set(["claims_status", "claims_period"]);

/** `dashboardHref` is where a Team row's link reopens this dashboard for one RM or branch. */
export function widgetRegistry(dashboardHref: string, session: SessionUser): Record<string, WidgetImpl> {
  const all = [...businessWidgets(dashboardHref), ...workWidgets, ...leadWidgets, ...insuranceComplianceWidgets, ...practiceWidgets, ...sheetWidgets, ...opportunityWidgets, ...ownerDependencyWidgets, ...pipelineWidgets, ...clientActivityWidgets];
  // A card about clients' investments, or about claims, needs that permission wherever it is placed.
  const amounts = seesAmounts(session);
  const claims = can(session.roles, "insurance.claims.view", session.permissions);
  const shown = all.filter((w) => (amounts || !MONEY_WIDGETS.has(w.key)) && (claims || !CLAIM_WIDGETS.has(w.key)));
  return Object.fromEntries(shown.map((w) => [w.key, w]));
}
