/**
 * Sidebar access catalog — the single source of truth for *which sidebar items*
 * an MFD (admin → tenant) and a team member (MFD → user) can open.
 *
 * Mirrors the NAV array in src/app/dashboard/layout.tsx. Each entry is keyed by
 * the item's href (stable + unique). KEEP IN SYNC when nav items are added.
 *
 * "Core" items (Dashboard, Billing, Firm Profile, Settings, Help) are always
 * accessible and are intentionally excluded from the catalog so an owner can
 * never accidentally lock a firm out of billing/settings.
 *
 * Gating model (dashboard layout):
 *   role gate  →  tenant nav grant (admin → MFD)  →  user nav grant (MFD → team)
 *
 *   tenant grant: subscriptions.allowed_nav  (null = the package-module default)
 *   user grant:   users.enabled_modules       (null = inherit the tenant's set)
 *                 — owners always get the full tenant set.
 */

export type NavAccessItem = { key: string; label: string; module?: string };
export type NavAccessGroup = { title: string; items: NavAccessItem[] };

export const NAV_ACCESS_GROUPS: NavAccessGroup[] = [
  {
    // The whole Dashboards module. Grouped on its own so an admin can disable the
    // entire module for a tenant / user / package with one "Disable all" click.
    // (No `module` key — these stay granted by default under coarse package
    // gating; an explicit grant is what turns them off.)
    title: "Dashboards",
    items: [
      { key: "/dashboard/manage", label: "Manage dashboards" },
      { key: "/dashboard/team", label: "Team Dashboard" },
      { key: "/dashboard/team/scorecard", label: "Team Scorecard" },
    ],
  },
  {
    title: "Home",
    items: [
      // AINA Academy (role-based training). A Sidebar Access item since 2026-12-12 so Aina Admin can show or
      // hide it per firm / team member; its sub-pages (/academy/team, /academy/<track>/<lesson>) follow this key.
      { key: "/dashboard/academy", label: "AINA Academy" },
    ],
  },
  {
    title: "Work",
    items: [
      { key: "/dashboard/tasks", label: "Tasks", module: "tasks" },
      { key: "/dashboard/approvals", label: "Approvals" },
      { key: "/dashboard/whatsapp", label: "WhatsApp Chats", module: "broadcasts" },
      { key: "/dashboard/review-meetings", label: "Meetings", module: "review_meetings" },
      { key: "/dashboard/calendar", label: "Calendar" },
      { key: "/dashboard/service-requests", label: "Service Requests", module: "service_requests" },
      { key: "/dashboard/complaints", label: "Complaints", module: "complaints" },
    ],
  },
  {
    title: "Clients",
    items: [
      { key: "/dashboard/leads", label: "Leads", module: "lead_management" },
      { key: "/dashboard/investors", label: "Clients", module: "client_master" },
      // Opportunities is NOT its own grant: it comes with Clients (NAV_PATH_ALIASES).
      { key: "/dashboard/families", label: "Families", module: "family_mapping" },
      { key: "/dashboard/risk-profiles", label: "Risk Profiles", module: "risk_profile" },
      { key: "/dashboard/discovery", label: "Discovery (Fact-find)" },
      // Blueprint: the client onboarding journey bar on a client's page and Settings > Stages & journeys.
      // Off for a firm = both are hidden, and so is the lead page's bar (its header still has Convert to client).
      { key: "/dashboard/settings/blueprints", label: "Blueprints (client journey bar & stage settings)" },
    ],
  },
  {
    title: "Planning Tools",
    items: [
      { key: "/dashboard/calculators", label: "Calculators" },
      { key: "/dashboard/goals", label: "Goals", module: "goal_planning" },
      { key: "/dashboard/financial-plans", label: "Financial Health Check", module: "goal_planning" },
      { key: "/dashboard/proposals", label: "Proposals", module: "proposals" },
      { key: "/dashboard/insurance", label: "Insurance", module: "insurance" },
      { key: "/dashboard/insurance-claims", label: "Insurance Claims", module: "insurance" },
      { key: "/dashboard/insurance/renewals", label: "Insurance Renewals", module: "insurance" },
      { key: "/dashboard/insurance/protection-gap", label: "Protection-Gap Radar", module: "insurance" },
      { key: "/dashboard/insurance/commission", label: "Insurance Commission", module: "insurance" },
    ],
  },
  {
    title: "Business",
    items: [
      { key: "/dashboard/sips", label: "SIP Book", module: "sip_tracker" },
      { key: "/dashboard/sip-rejections", label: "SIP Rejections", module: "sip_rejection" },
      { key: "/dashboard/sips/at-risk", label: "SIP At-Risk", module: "sip_tracker" },
      { key: "/dashboard/transactions", label: "MF Transactions", module: "transactions" },
      { key: "/dashboard/business-entries", label: "Business Entries", module: "business_entries" },
      { key: "/dashboard/fixed-deposits", label: "Fixed Deposits" },
    ],
  },
  {
    title: "Insights",
    items: [
      { key: "/dashboard/reports", label: "Reports", module: "reports" },
      { key: "/dashboard/reports/trail-forecast", label: "Trail Forecast" },
      { key: "/dashboard/portfolio-intelligence", label: "Portfolio Insights" },
      { key: "/dashboard/reports/churn-risk", label: "Churn-risk Radar" },
      { key: "/dashboard/reports/tax-harvesting", label: "Tax-Harvesting" },
      { key: "/dashboard/reports/cross-sell", label: "Cross-sell Radar" },
      { key: "/dashboard/finances", label: "Practice Finances", module: "reports" },
      { key: "/dashboard/ai-assistant", label: "Aina Copilot", module: "ai_assistant" },
    ],
  },
  {
    title: "Automation",
    items: [
      { key: "/dashboard/workflows/rules", label: "Automations", module: "automation_workflows" },
      { key: "/dashboard/workflows/actions", label: "Automation Actions", module: "automation_workflows" },
      { key: "/dashboard/workflows/runs", label: "Automation Run History", module: "automation_workflows" },
      { key: "/dashboard/templates", label: "Message Templates", module: "broadcasts" },
      { key: "/dashboard/communications", label: "Communications", module: "broadcasts" },
      { key: "/dashboard/communications/responses", label: "Client Responses" },
      { key: "/dashboard/campaigns", label: "Marketing Campaigns", module: "marketing_campaigns" },
    ],
  },
  {
    title: "Compliance",
    items: [
      { key: "/dashboard/documents", label: "Documents", module: "documents" },
      { key: "/dashboard/compliance", label: "DDQ Readiness", module: "ddq" },
      { key: "/dashboard/reports/nomination-tracker", label: "Nomination Tracker" },
      { key: "/dashboard/sops", label: "Operations Manual" },
      { key: "/dashboard/audit-log", label: "Audit Log", module: "audit_log" },
      { key: "/dashboard/privacy-requests", label: "Privacy Requests" },
      { key: "/dashboard/data-breaches", label: "Data Breaches" },
      { key: "/dashboard/legal-registrations", label: "Legal Registrations" },
      { key: "/dashboard/sub-distributors", label: "Sub-Distributors" },
    ],
  },
  {
    title: "Team",
    items: [
      { key: "/dashboard/employees", label: "Team Members", module: "employees" },
      { key: "/dashboard/attendance", label: "Attendance" },
      { key: "/dashboard/leave-applications", label: "Leave" },
      // Payroll and My pay are NOT grants: Payroll is gated by payroll.manage /
      // payroll.view (owner only by default) and My pay shows only the viewer's
      // own payslips. As catalog items they were hidden from every firm and
      // team member whose sidebar list was saved before payroll existed.
      { key: "/dashboard/announcements", label: "Announcements" },
      { key: "/dashboard/evaluation", label: "Evaluation" },
      { key: "/dashboard/trainings", label: "Team Trainings" },
    ],
  },
  {
    title: "Data & Admin",
    items: [
      { key: "/dashboard/rta-imports", label: "RTA File Imports", module: "transactions" },
      { key: "/dashboard/reconciliation", label: "Holdings Reconciliation", module: "transactions" },
      { key: "/dashboard/commission-reconciliation", label: "Brokerage Reconciliation", module: "reports" },
      { key: "/dashboard/schemes", label: "Scheme Master" },
      { key: "/dashboard/amc-empanelments", label: "AMC Empanelments" },
      { key: "/dashboard/duplicates", label: "Find Duplicates" },
      { key: "/dashboard/activities", label: "Activity Log" },
      { key: "/dashboard/product-offerings", label: "Products & Services" },
      { key: "/dashboard/merge-clients", label: "Merge Clients" },
      { key: "/dashboard/data-cleanup", label: "Data Clean-up" },
      { key: "/dashboard/trash", label: "Trash" },
    ],
  },
];

/** Never gated — always accessible regardless of grants. */
export const CORE_HREFS = new Set<string>([
  "/dashboard",
  "/dashboard/billing",
  "/dashboard/settings/firm-profile",
  "/dashboard/settings",
  "/dashboard/help",
]);

export const ALL_NAV_ITEMS: NavAccessItem[] = NAV_ACCESS_GROUPS.flatMap((g) => g.items);
const NAV_KEY_SET = new Set<string>(ALL_NAV_ITEMS.map((i) => i.key));

/** Is this href a catalog (gatable) sidebar item? */
export function isGatableNav(href: string): boolean {
  return NAV_KEY_SET.has(href);
}

/** Validate a stored grant — every key must be a known nav item (null = "all"). */
/**
 * A saved sidebar grant with only the keys the catalog still knows. Items get
 * removed from the sidebar (Pipeline Board, My Day, Operations, Content
 * Library, My Dashboards…) but their hrefs stay in `users.enabled_modules` and
 * `subscriptions.allowed_nav`; the edit forms send the stored list back, so
 * rejecting unknown keys made every user or tenant saved before a removal
 * impossible to save again ("one or more sidebar items are not recognised").
 * An unknown key grants nothing, so dropping it is always safe.
 */
export function knownNavKeys<T extends string[] | null | undefined>(keys: T): T {
  if (!keys) return keys;
  return keys.filter((k) => NAV_KEY_SET.has(k)) as T;
}

/**
 * The sidebar hrefs a TENANT can access. Resolution order (first that applies):
 *   1. explicit admin grant — subscriptions.allowed_nav
 *   2. package GRANULAR feature set — packages.enabled_features (per-feature
 *      Off/Included chosen in the AINA package editor)
 *   3. package COARSE module default (legacy) — items with no module, or whose
 *      module the package enables (the original `i.module` sidebar gate)
 *
 * Granular takes precedence over coarse so a package edited in the new
 * all-65-features editor controls the sidebar exactly; packages never touched
 * since the granular rollout keep their existing coarse behaviour unchanged.
 */
export function tenantAccessibleNavKeys(opts: {
  allowedNav: string[] | null;
  enabledModules: string[];
  enabledFeatures?: string[] | null;
}): string[] {
  if (opts.allowedNav) return opts.allowedNav.filter((k) => NAV_KEY_SET.has(k));
  if (opts.enabledFeatures && opts.enabledFeatures.length > 0) {
    return opts.enabledFeatures.filter((k) => NAV_KEY_SET.has(k));
  }
  const modSet = new Set(opts.enabledModules);
  const noGating = modSet.size === 0; // demo/dev with no package = allow all
  return ALL_NAV_ITEMS.filter((i) => !i.module || noGating || modSet.has(i.module)).map((i) => i.key);
}

/**
 * The granular included-feature list equivalent to a coarse `enabledModules`
 * set — every always-on item (no module) plus every item whose module is
 * enabled. Used to PRE-FILL the granular editor for a legacy package and as the
 * gating fallback. Mirrors the coarse branch of `tenantAccessibleNavKeys`.
 */
export function defaultFeaturesForModules(enabledModules: string[]): string[] {
  const modSet = new Set(enabledModules);
  const noGating = modSet.size === 0;
  return ALL_NAV_ITEMS.filter((i) => !i.module || noGating || modSet.has(i.module)).map((i) => i.key);
}

/**
 * Derive the coarse module set implied by a granular feature list — a module
 * is "on" if at least one of its features is included. Lets us keep
 * packages.enabled_modules (consumed by hasModule() feature checks) in sync
 * when a package is saved granularly.
 */
export function coarseModulesFromFeatures(features: string[]): string[] {
  const keySet = new Set(features);
  const mods = new Set<string>();
  for (const item of ALL_NAV_ITEMS) {
    if (item.module && keySet.has(item.key)) mods.add(item.module);
  }
  return [...mods];
}

/**
 * Pages that are part of another page's grant, not a grant of their own.
 *
 * Opportunities is part of the client record (it is on every client page), so
 * whoever may open Clients may open it. As its own catalog item it was hidden
 * from every firm and team member whose sidebar list was saved before it
 * existed (2026-10-03): an explicit list only ever shows what it names. The
 * sidebar item carries the same key as its `accessKey` (dashboard layout).
 *
 * Insurance Reports is part of Insurance: under Reports, an insurance desk
 * limited to its own modules saw it in the menu and was refused the page.
 */
export const NAV_PATH_ALIASES: Record<string, string> = {
  "/dashboard/opportunities": "/dashboard/investors",
  "/dashboard/reports/insurance": "/dashboard/insurance",
};

/**
 * The gatable sidebar key that `pathname` belongs to — exact match or as a path
 * prefix (e.g. /dashboard/investors/123 → /dashboard/investors) — or null for a
 * core/un-gated route. Lets the dashboard layout ENFORCE nav access on direct
 * navigation, not merely hide the sidebar item (audit: UI-only gating bypass).
 */
export function gatedNavKeyForPath(pathname: string): string | null {
  if (!pathname || CORE_HREFS.has(pathname)) return null;
  for (const [prefix, key] of Object.entries(NAV_PATH_ALIASES)) {
    if (pathname === prefix || pathname.startsWith(prefix + "/")) return key;
  }
  let best: string | null = null;
  for (const key of NAV_KEY_SET) {
    if (pathname === key || pathname.startsWith(key + "/")) {
      if (!best || key.length > best.length) best = key; // longest (most specific) match
    }
  }
  return best;
}
