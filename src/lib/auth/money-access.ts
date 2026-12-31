/**
 * "See clients' investment amounts" (`investor.amounts.view`, 2026-12-30): which
 * pages, routes and dashboard cards are about clients' MONEY.
 *
 * Seeing a client and seeing their money are two permissions, so a firm that
 * also runs an insurance business can keep the two teams apart. Every working
 * role holds it by default; an owner unticks it for a person.
 *
 * Enforced in three places:
 *   · here, by path, in src/middleware.ts — a page or route that is only money
 *     is refused before it runs (and left out of the sidebar);
 *   · `maskAmounts` / `amountFields` (lib/investors/amounts.ts) — a client or
 *     family record that also carries money goes out with the figures blank;
 *   · dashboard cards (`MONEY_WIDGETS`) and role dashboards (`money: true`).
 *
 * A NEW money page or route: add it here. Pure and Edge-safe.
 */

import { can, type Capability } from "./rbac";

type SessionLike = { roles: string[]; permissions?: string[] | null };

export const AMOUNTS_CAP = "investor.amounts.view" as const;
export const AMOUNTS_MESSAGE = "Your access does not include clients' investment amounts.";

export function seesAmounts(session: SessionLike): boolean {
  return can(session.roles, AMOUNTS_CAP, session.permissions);
}

/** First path part(s) after /dashboard whose page is only about clients' investments. */
const PAGES = [
  "sips", "sip-rejections", "transactions", "business-entries", "fixed-deposits", "nse-orders", "equity", "expected-inflows",
  "portfolio-intelligence", "goals", "financial-plans", "reconciliation", "commission-reconciliation", "rta-imports", "ai-assistant",
  // A proposal carries the client's holdings; a discovery form, their income and assets.
  "proposals", "discovery", "families/at-risk", "practice/strategy", "evaluation", "team/scorecard",
  // Reports
  "reports/branch-review", "reports/branch-rm", "reports/business-mis", "reports/business-projections", "reports/churn-risk",
  "reports/cross-sell", "reports/custom", "reports/equity-team", "reports/growth-mis", "reports/impact-attribution", "reports/metric",
  "reports/net-sales", "reports/practice-health", "reports/redemption", "reports/referral-radar", "reports/revenue-intelligence", "reports/risk-drift",
  "reports/sif-status", "reports/sip-expiry", "reports/sip-health", "reports/sip-rejection", "reports/suitability-matrix",
  "reports/systematic-recon", "reports/systematic-sheet", "reports/tax", "reports/tax-harvesting", "reports/trail-forecast",
];

/** The same under /api. */
const ROUTES = [
  "sips", "sip-rejections", "transactions", "business-entries", "fixed-deposits", "nse", "equity", "expected-inflows",
  "portfolio-intelligence", "goals", "financial-plans", "reconciliation", "commission-reconciliation", "rta", "rta-imports",
  "proposals", "discovery", "practice/strategy",
  "ai/ask", "ai/ask-book", "ai/chats", "ai/client-brief", "ai/qrr-commentary", "ai/retention-action",
  "reports/branch-rm", "reports/equity-team", "reports/net-sales", "reports/redemption", "reports/saved", "reports/sif-status",
  "reports/sip-health", "reports/sip-rejection", "reports/systematic-recon", "reports/systematic-sheet",
];

/** Money pages and routes that hang under a record the person may open. */
const NESTED: readonly RegExp[] = [
  /^\/dashboard\/investors\/[^/]+\/review-report(\/|$)/,
  /^\/dashboard\/review-meetings\/[^/]+\/portfolio(\/|$)/,
  /^\/api\/investors\/[^/]+\/(valuation|capital-gains|held-schemes|wealth-story|statement|portfolio-link)(\/|$)/,
  /^\/api\/families\/[^/]+\/statement(\/|$)/,
  /^\/api\/review-meetings\/[^/]+\/(prep|portfolio)(\/|$)/,
];

const under = (path: string, base: string, list: readonly string[]) =>
  list.some((p) => path === `${base}/${p}` || path.startsWith(`${base}/${p}/`));

/** Is this page or route only about clients' investments? */
export function isMoneyPath(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "");
  if (path.startsWith("/dashboard/") && under(path, "/dashboard", PAGES)) return true;
  if (path.startsWith("/api/") && under(path, "/api", ROUTES)) return true;
  return NESTED.some((re) => re.test(path));
}

/** Insurance pages and the permission each needs. The first match decides. Their routes check it themselves. */
const INSURANCE_PAGES: ReadonlyArray<[string, Capability | null]> = [
  // Who has no cover: open to anyone who may see the client, as before the split.
  ["insurance/protection-gap", null],
  ["insurance-claims", "insurance.claims.view"],
  ["insurance/commission", "insurance.commission.view"],
  ["insurance", "insurance.view"],
];

/** Is this an insurance page the person may not open? An old link or a bookmark then says so, instead of failing. */
export function insurancePageRefused(pathname: string, session: SessionLike): boolean {
  const path = pathname.replace(/\/+$/, "");
  const need = INSURANCE_PAGES.find(([p]) => under(path, "/dashboard", [p]))?.[1];
  return !!need && !can(session.roles, need, session.permissions);
}

/** Dashboard cards that show clients' investments or the business they bring. */
export const MONEY_WIDGETS: ReadonlySet<string> = new Set([
  "kpi_row", "team_table", "branch_table", "money_movement", "top_clients", "business_trend", "sip_health", "aum_mix", "brokerage",
  "business_entries", "sip_flow", "sip_rejection_status", "cross_sell", "client_book", "owner_dependency", "proposal_pipeline",
]);
