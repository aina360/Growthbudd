/**
 * The short menu (2026-12-16): a new team member sees the 8–10 sidebar items
 * their role works in every day, not the whole CRM. Everything else stays one
 * click away under "All modules" and in Ctrl/Cmd+K — nothing is taken away,
 * only tucked out of sight. The owner always sees every item.
 *
 * Keyed by the sidebar item's HREF (not its access key), so Life and General
 * Insurance can be chosen separately. Access still comes from the layout's
 * role / module / grant checks: a role list can only SHOW an item the person
 * may already open, never grant one.
 *
 * Each firm may change the lists (Settings → Menu by role, `firm_menu_settings`,
 * migration 0359); with no row the defaults below apply.
 *
 * MENU_CHOICES mirrors NAV in src/app/dashboard/layout.tsx. An item added there
 * and not here still works — it simply sits under "All modules" for everyone
 * but the owner until it is added.
 */

export type MenuRole =
  | "rm"
  | "branch_head"
  | "back_office"
  | "compliance"
  | "marketing"
  | "insurance_team"
  | "service_team"
  | "team_member"
  | "viewer";

export const MENU_ROLES: { key: MenuRole; label: string }[] = [
  { key: "rm", label: "Relationship Manager" },
  { key: "branch_head", label: "Branch Head" },
  { key: "back_office", label: "Back Office" },
  { key: "compliance", label: "Compliance" },
  { key: "insurance_team", label: "Insurance Team" },
  { key: "service_team", label: "Service Team" },
  { key: "marketing", label: "Marketing" },
  { key: "team_member", label: "Limited Team Member" },
  { key: "viewer", label: "Viewer" },
];

/** Always in the short menu: where every login lands. */
export const ALWAYS_SHOWN = ["/dashboard"];

export const TEAM_USAGE_HREF = "/dashboard/team-usage";

export const MENU_CHOICES: { title: string; items: { href: string; label: string }[] }[] = [
  { title: "Home", items: [{ href: "/dashboard/academy", label: "AINA Academy" }] },
  {
    title: "Work",
    items: [
      { href: "/dashboard/tasks", label: "Tasks" },
      { href: "/dashboard/approvals", label: "Approvals" },
      { href: "/dashboard/review-meetings", label: "Meetings" },
      { href: "/dashboard/service-requests", label: "Service Requests" },
      { href: "/dashboard/visitors", label: "Visitor Register" },
      { href: "/dashboard/couriers", label: "Couriers" },
      { href: "/dashboard/whatsapp", label: "WhatsApp Chats" },
      { href: "/dashboard/daily-activities", label: "Daily Activities" },
      { href: "/dashboard/companies", label: "Company Master" },
    ],
  },
  {
    title: "Clients",
    items: [
      { href: "/dashboard/leads", label: "Leads" },
      { href: "/dashboard/investors", label: "Clients" },
      { href: "/dashboard/opportunities", label: "Opportunities" },
      { href: "/dashboard/families", label: "Families" },
      { href: "/dashboard/risk-profiles", label: "Risk Profiles" },
      { href: "/dashboard/discovery", label: "Discovery (Fact-find)" },
      { href: "/dashboard/support/feedback", label: "Client Feedback" },
    ],
  },
  {
    title: "Planning Tools",
    items: [
      { href: "/dashboard/calculators", label: "Calculators" },
      { href: "/dashboard/goals", label: "Goals" },
      { href: "/dashboard/financial-plans", label: "Financial Health Check" },
      { href: "/dashboard/proposals", label: "Proposals" },
    ],
  },
  {
    title: "Insurance",
    items: [
      { href: "/dashboard/insurance/life", label: "Life Insurance" },
      { href: "/dashboard/insurance/general", label: "General Insurance" },
      { href: "/dashboard/insurance/renewals", label: "Insurance Renewals" },
      { href: "/dashboard/insurance-claims", label: "Insurance Claims" },
      { href: "/dashboard/insurance/protection-gap", label: "Protection-Gap Radar" },
      { href: "/dashboard/insurance/commission", label: "Insurance Commission" },
    ],
  },
  {
    title: "Business",
    items: [
      { href: "/dashboard/sips", label: "SIP Book" },
      { href: "/dashboard/transactions", label: "MF Transactions" },
      { href: "/dashboard/business-entries", label: "Business Entries" },
      { href: "/dashboard/fixed-deposits", label: "Fixed Deposits" },
      { href: "/dashboard/equity", label: "Equity desk" },
      { href: "/dashboard/expected-inflows", label: "Expected Inflows" },
    ],
  },
  {
    title: "Insights",
    items: [
      { href: "/dashboard/reports", label: "Reports" },
      { href: "/dashboard/portfolio-intelligence", label: "Portfolio Insights" },
      { href: "/dashboard/finances", label: "Practice Finances" },
      { href: "/dashboard/ai-assistant", label: "Aina Copilot" },
    ],
  },
  { title: "Compliance", items: [{ href: "/dashboard/documents", label: "Documents" }] },
  {
    title: "Team",
    items: [
      { href: TEAM_USAGE_HREF, label: "Team Usage" },
      { href: "/dashboard/attendance", label: "Attendance" },
      { href: "/dashboard/leave-applications", label: "Leave" },
      { href: "/dashboard/payroll", label: "Payroll" },
      { href: "/dashboard/my-pay", label: "My pay" },
      { href: "/dashboard/induction", label: "Induction" },
      { href: "/dashboard/trainings", label: "Team Trainings" },
      { href: "/dashboard/announcements", label: "Announcements" },
      { href: "/dashboard/evaluation", label: "Evaluation" },
    ],
  },
  {
    title: "Practice",
    items: [
      { href: "/dashboard/practice", label: "Practice Systems" },
      { href: "/dashboard/sops", label: "Operations Manual" },
    ],
  },
  {
    title: "Data & Admin",
    items: [
      { href: "/dashboard/rta-imports", label: "RTA File Imports" },
      { href: "/dashboard/reconciliation", label: "Holdings Reconciliation" },
      { href: "/dashboard/commission-reconciliation", label: "Brokerage Reconciliation" },
      { href: "/dashboard/duplicates", label: "Find Duplicates" },
      { href: "/dashboard/activities", label: "Activity Log" },
      { href: "/dashboard/settings", label: "Settings" },
    ],
  },
];

/** Every policy on one list (lib/insurance/one-policy-list.ts): one item in place of the two sides. */
export const POLICIES_HREF = "/dashboard/insurance";
/** Requests for quotation: offered only to a firm with the switch "insuranceRfq". */
export const RFQ_HREF = "/dashboard/insurance/rfq";
/** Insurance Reports: offered only to a firm with the switch "insuranceReports". */
export const REPORTS_HREF = "/dashboard/reports/insurance";
/** What clients were offered: the same switch. */
export const QUOTATIONS_HREF = "/dashboard/insurance/quotations";
export const POLICY_SIDES = ["/dashboard/insurance/life", "/dashboard/insurance/general"];
export const onePolicyItem = (hrefs: string[]): string[] => [...new Set(hrefs.map((h) => (POLICY_SIDES.includes(h) ? POLICIES_HREF : h)))];

/** The settings page's choices; a firm with one policy list is offered Policies. */
export function menuChoices(oneList: boolean, rfq = false, reports = false): typeof MENU_CHOICES {
  if (!oneList && !rfq && !reports) return MENU_CHOICES;
  return MENU_CHOICES.map((g) => {
    if (g.title !== "Insurance") return g;
    const items = oneList ? [{ href: POLICIES_HREF, label: "Policies" }, ...g.items.filter((i) => !POLICY_SIDES.includes(i.href))] : g.items;
    const all = rfq ? items.flatMap((i) => (i.href === "/dashboard/insurance/renewals" ? [i, { href: RFQ_HREF, label: "RFQs" }, { href: QUOTATIONS_HREF, label: "Quotations" }] : [i])) : items;
    return { ...g, items: reports ? [...all, { href: REPORTS_HREF, label: "Insurance Reports" }] : all };
  });
}

export const MENU_HREFS = new Set([POLICIES_HREF, RFQ_HREF, QUOTATIONS_HREF, REPORTS_HREF, ...MENU_CHOICES.flatMap((g) => g.items.map((i) => i.href))]);

/** The firm's starting lists. Attendance is on each: it is where people punch in. */
export const DEFAULT_ROLE_MENUS: Record<MenuRole, string[]> = {
  rm: [
    "/dashboard/tasks", "/dashboard/review-meetings", "/dashboard/leads", "/dashboard/investors",
    "/dashboard/opportunities", "/dashboard/families", "/dashboard/proposals", "/dashboard/sips",
    "/dashboard/attendance",
  ],
  branch_head: [
    "/dashboard/tasks", "/dashboard/approvals", "/dashboard/review-meetings", "/dashboard/leads", "/dashboard/investors",
    "/dashboard/opportunities", "/dashboard/sips", "/dashboard/business-entries", "/dashboard/reports",
    TEAM_USAGE_HREF, "/dashboard/attendance",
  ],
  back_office: [
    "/dashboard/tasks", "/dashboard/service-requests", "/dashboard/investors", "/dashboard/sips",
    "/dashboard/transactions", "/dashboard/business-entries", "/dashboard/rta-imports",
    "/dashboard/reconciliation", "/dashboard/attendance",
  ],
  compliance: [
    "/dashboard/tasks", "/dashboard/investors", "/dashboard/risk-profiles", "/dashboard/service-requests",
    "/dashboard/documents", "/dashboard/reports", "/dashboard/sops", "/dashboard/trainings", "/dashboard/attendance",
  ],
  marketing: [
    "/dashboard/tasks", "/dashboard/leads", "/dashboard/calculators", "/dashboard/announcements",
    "/dashboard/attendance",
  ],
  insurance_team: [
    "/dashboard/tasks", "/dashboard/insurance/life", "/dashboard/insurance/general",
    "/dashboard/insurance/renewals", "/dashboard/insurance-claims", "/dashboard/insurance/protection-gap",
    "/dashboard/service-requests", "/dashboard/attendance",
  ],
  service_team: [
    "/dashboard/tasks", "/dashboard/service-requests", "/dashboard/support/feedback", "/dashboard/investors",
    "/dashboard/documents", "/dashboard/attendance",
  ],
  team_member: [
    "/dashboard/tasks", "/dashboard/review-meetings", "/dashboard/leads", "/dashboard/investors",
    "/dashboard/attendance",
  ],
  viewer: ["/dashboard/investors", "/dashboard/reports"],
};

/** What the firm stored (firm_menu_settings). Missing roles use the defaults. */
export type FirmMenuSettings = {
  enabled: boolean;
  menus: Partial<Record<MenuRole, string[]>>;
  /** Roles whose people get their list and nothing else: no "All modules", and
   *  the other modules do not open by their address either. */
  only?: MenuRole[] | null;
};

/** The insurance desk's items (lib/auth/insurance-desk.ts), in the order of the work. */
export const INSURANCE_DESK_MENU = [
  "/dashboard/leads", "/dashboard/investors", "/dashboard/opportunities", "/dashboard/review-meetings",
  "/dashboard/tasks", "/dashboard/insurance/life", "/dashboard/insurance/general", "/dashboard/insurance/renewals",
  RFQ_HREF, QUOTATIONS_HREF, "/dashboard/insurance-claims", "/dashboard/insurance/protection-gap", "/dashboard/insurance/commission",
  REPORTS_HREF, "/dashboard/documents", "/dashboard/companies", "/dashboard/attendance", "/dashboard/leave-applications",
];

/** A firm with an insurance desk: that team starts on its own list, and only that list. What the firm saved wins.
 *  Its policies are one list, so Life and General in any role's menu are the one Policies item. */
export function withInsuranceDesk(firm: FirmMenuSettings | null, desk: boolean): FirmMenuSettings | null {
  if (!desk) return firm;
  const menus: FirmMenuSettings["menus"] = { insurance_team: INSURANCE_DESK_MENU, ...(firm?.menus ?? {}) };
  for (const { key } of MENU_ROLES) if (menus[key]) menus[key] = onePolicyItem(menus[key]!);
  return {
    enabled: firm?.enabled !== false,
    menus,
    only: firm?.only ?? ["insurance_team"],
  };
}

/** `ops` is back_office's alias everywhere else in the CRM. */
function menuRoleOf(role: string): MenuRole | null {
  if (role === "ops") return "back_office";
  return MENU_ROLES.some((r) => r.key === role) ? (role as MenuRole) : null;
}

/** The list a role gets at this firm: the firm's own, else the default. */
export function roleMenu(role: MenuRole, firm: FirmMenuSettings | null): string[] {
  const own = firm?.menus?.[role];
  return Array.isArray(own) ? own : DEFAULT_ROLE_MENUS[role];
}

/**
 * The hrefs a person's short menu shows, or null for the full menu: the owner,
 * a firm that switched the short menu off, or someone with no menu role
 * (platform staff). Several roles add their lists together.
 */
export function shortMenuFor(roles: string[], firm: FirmMenuSettings | null): Set<string> | null {
  if (roles.includes("owner")) return null;
  if (firm && firm.enabled === false) return null;
  const keys = [...new Set(roles.map(menuRoleOf).filter((r): r is MenuRole => r !== null))];
  if (!keys.length) return null;
  const out = new Set<string>(ALWAYS_SHOWN);
  for (const k of keys) for (const h of roleMenu(k, firm)) out.add(h);
  return out;
}

/** True when every role this person holds is limited to its list (FirmMenuSettings.only). */
export function onlyTheirModules(roles: string[], firm: FirmMenuSettings | null): boolean {
  if (!firm?.only?.length || !shortMenuFor(roles, firm)) return false;
  return roles.every((r) => { const k = menuRoleOf(r); return k !== null && firm.only!.includes(k); });
}

/** Keep only known roles, once each. */
export function cleanRoles(roles: unknown): MenuRole[] {
  if (!Array.isArray(roles)) return [];
  return MENU_ROLES.map((r) => r.key).filter((k) => roles.includes(k));
}

/** Keep only known menu items, once each — what the settings API stores. */
export function cleanMenu(hrefs: unknown): string[] {
  if (!Array.isArray(hrefs)) return [];
  return [...new Set(hrefs.filter((h): h is string => typeof h === "string" && MENU_HREFS.has(h)))];
}
