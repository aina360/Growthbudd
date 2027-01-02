import { cache } from "react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button-class";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  LayoutDashboard,
  ShieldCheck,
  ShieldAlert,
  Users,
  Workflow,
  MessageSquare,
  ListChecks,
  Settings,
  HeartHandshake,
  Target,
  TrendingUp,
  Repeat,
  Shuffle,
  FileSignature,
  Shield,
  UserCog, GraduationCap, School, BookOpenCheck,
  CalendarOff,
  CalendarCheck,
  BarChart3,
  FolderArchive,
  Scale,
  Lock,
  Bot,
  CreditCard,
  AlertTriangle,
  Briefcase,
  Boxes,
  PhoneCall,
  CopyCheck,
  PieChart,
  Calculator,
  Wallet,
  ReceiptText,
  // palette-only pages (PALETTE_ONLY)
  Zap, Activity, Megaphone, FileCheck, ScrollText, ClipboardCheck, Stamp, Network, Package, Copy, Sparkles, Trash2,
  // ── unique-icon replacements for the de-duplicated sidebar ──
  UserPlus,
  Presentation,
  LayoutTemplate,
  Gauge,
  ClipboardList,
  BellRing,
  FolderOpen,
  Building2,
  LifeBuoy,
  IndianRupee,
  Landmark,
  Crosshair,
  LineChart,
  DoorOpen,
  Truck,
  FileQuestion,
  FileText,
  CalendarClock,
  HeartPulse,
  Umbrella, MessageCircle,
  Hourglass,
} from "lucide-react";
import { eq, sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { tenants, users, tenantUiLayouts } from "@/db/schema";
import { requireSession, requirePageSession } from "@/lib/auth/session";
import { primaryRoleLabel, can, type Capability } from "@/lib/auth/rbac";
import { isMoneyPath, seesAmounts } from "@/lib/auth/money-access";
import { loadTenantLicense, isPathAllowedWhenRestricted } from "@/lib/auth/license";
import { isPathAllowedDuringSetup, onboardingGate } from "@/lib/legal/documents";
import { tenantAccessibleNavKeys, isGatableNav, gatedNavKeyForPath } from "@/config/nav-access";
import { pickLogo } from "@/lib/branding/logo";
import type { Metadata } from "next";
import { GlobalSearch } from "@/components/layout/GlobalSearch";
import { QuickAdd, type QuickAddItem } from "@/components/layout/QuickAdd";
import { BackButton } from "@/components/layout/BackButton";
import { NotificationBell } from "@/components/layout/NotificationBell";
import { TeamChat } from "@/components/chat/TeamChat";
import { BirthdayBell } from "@/components/layout/BirthdayBell";
import { CalendarShortcut } from "@/components/layout/CalendarShortcut";
import { HelpMenu } from "@/components/layout/HelpMenu";
import { Tooltip } from "@/components/ui/Tooltip";
import { DesktopSidebar } from "@/components/layout/DesktopSidebar";
import { ShellBox } from "@/components/layout/ShellBox";
import { CustomizableNav, type NavItemData } from "@/components/layout/CustomizableNav";
import { loadModuleControls } from "@/lib/platform/module-controls";
import { QuickCreateFab } from "@/components/layout/QuickCreateFab";
import { ContentWatchdog } from "@/components/layout/ContentWatchdog";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { KeyboardShortcuts } from "@/components/layout/KeyboardShortcuts";
import { ActivityLauncher } from "@/components/activities/ActivityLauncher";
import { SessionEndedGuard } from "@/components/common/SessionEndedGuard";
import { WhatsAppChatHost } from "@/components/comms/WhatsAppChatHost";
import ProductTour from "@/components/layout/ProductTour";
import { MobileNav } from "@/components/layout/MobileNav";
import { ProfileMenu } from "@/components/layout/ProfileMenu";
import { ToastProvider } from "@/components/ui/Toast";
import { REPORT_EVERYONE_FLAG } from "@/lib/reports/definition";
import { FAMILY_MEETING_FLAG } from "@/lib/review-meetings/family-flag";
import { FirmFlagsProvider } from "@/components/common/FirmFlags";
import { ENTRY_STATUS_FLAG } from "@/lib/business/entry-options";
import { TASK_TIMES_FLAG } from "@/lib/tasks/task-times";
import { TASK_ALL_WORK_STATUS_FLAG, workScopeOf } from "@/lib/tasks/status-choices";
import { TASK_ASSIGN_TO_FLAG, TASK_CLEAR_DESCRIPTION_FLAG } from "@/lib/tasks/form-layout";
import { TASK_FORM_FLAGS } from "@/lib/tasks/request-flags";
import { NO_FOLLOW_UP_MEETING_FLAG } from "@/lib/review-meetings/type-choices";
import { MEETING_REMINDERS_FLAG } from "@/lib/review-meetings/reminders";
import { CLIENT_GSTIN_FLAG } from "@/lib/investors/client-types";
import { CanDeleteProvider } from "@/components/common/CanDelete";
import { SeesAmountsProvider } from "@/components/common/SeesAmounts";
import { NOMINEE_FOUR_ID_TYPES_FLAG, NOMINEE_IDENTITY_FLAG } from "@/lib/investors/nominee-identity";
import { PREMIUM_YEARS_FLAG } from "@/lib/insurance/premium-years";
import { COMMISSION_FLOW_FLAG } from "@/lib/insurance/commission/core";
import { POLICY_CARE_FLAG } from "@/lib/insurance/policy-care/core";
import { INSURANCE_LEADS_FLAG } from "@/lib/insurance/leads/core";
import { POLICY_BASIS_FLAG } from "@/lib/insurance/policy-basis";
import { MEMBERS_FROM_CLIENTS_FLAG } from "@/lib/insurance/insured-members";
import { PROPOSER_FROM_CLIENT_FLAG } from "@/lib/insurance/proposer-from-client";
import { TASK_BOARD_BLOCKED_LAST_FLAG } from "@/lib/tasks/board-order";
import { TASK_MIS_FLAG } from "@/lib/reports/task-mis-core";
import { MANUAL_SUB_TASKS_FLAG } from "@/lib/tasks/manual-sub-tasks";
import { TEAMS_MEETINGS_FLAG } from "@/lib/integrations/teams/rules";
import { OWN_STEP_FLAG } from "@/lib/tasks/own-step";
import { PROPOSAL_PORTFOLIO_FLAG } from "@/lib/proposals/portfolio-flag";
import { TASK_CLIENT_COLUMN_FIRST_FLAG } from "@/lib/tasks/client-column-first";
import { ConfirmProvider } from "@/components/ui/ConfirmProvider";
import { buildTenantThemeCss } from "@/lib/branding/theme";
import { overdueTaskSql } from "@/lib/metrics/tasks";
import { formatDate } from "@/lib/format";
import { INSURANCE_FOLDER_FLAG } from "@/lib/nav/insurance-folder";
import { worksOnSql } from "@/lib/tasks/collaborators-sql";
import { INSURANCE_NAV_KEY } from "@/lib/nav/insurance-items";
import { onlyTheirModules, POLICIES_HREF, POLICY_SIDES, QUOTATIONS_HREF, RFQ_HREF, shortMenuFor, withInsuranceDesk, type FirmMenuSettings } from "@/lib/nav/short-menu";
import { INSURANCE_DESK_FLAG } from "@/lib/auth/insurance-desk";
import { loadFirmMenu } from "@/lib/nav/firm-menu";

export const dynamic = "force-dynamic";

type NavItem = {
  href: string;
  label: string;
  icon: any;
  /** Required role (any of). If omitted, visible to all. */
  roles?: string[];
  /** Required module key — gated by tenant package. */
  module?: string;
  /** Required capability (any of) — for pages a role grant cannot express (payroll). */
  caps?: Capability[];
  /** Capabilities (any of) that show the item to a person whose role is not in `roles`. */
  grant?: Capability[];
  /** As `grant`, but only when ticked for this person: a role's default does not count. */
  orTicked?: Capability;
  /** Where this per-firm flag is on, an item shown by `orTicked` is also outside "All modules". */
  orTickedFlag?: string;
  /** Always tag as Beta, regardless of the platform Module Controls setting. */
  beta?: boolean;
  /** The key access is granted by, when it differs from `href` — a page that
   *  moved keeps the key firms' grants, Module Controls and people's module
   *  lists were stored under (see src/config/nav-access.ts: never change a key). */
  accessKey?: string;
  /** A per-firm feature flag that must be on (Aina Admin → the firm → feature flags). */
  flag?: string;
  /** The group this item used to sit in: a saved sidebar that still has it
   *  there moves it to its new group once (CustomizableNav reconcile). */
  movedFrom?: string;
  /** The item this one took over from: a saved sidebar or pin that holds it
   *  shows this one in its place (CustomizableNav expandReplaced). */
  replaces?: string | string[];
};

type NavSection = { title: string; items: NavItem[] };

/** "Owner / Admin / Back-office". Owner is the tenant admin; ops is back_office's alias. */
const DATA_ADMIN_ROLES = ["owner", "back_office", "ops"];

const NAV: NavSection[] = [
  // Ten groups, ordered by how often a person opens them. Two rules hold for
  // every item below:
  //   1. The menu label is the page's H1, word for word. A user who clicks
  //      "Families" must land on a page titled "Families", not "Family mapping".
  //   2. Every role gate and module key is preserved from the previous layout;
  //      only Data & Admin is narrowed, to the people who run the back office.
  //
  // Some pages are deliberately NOT in the sidebar any more (campaigns, DDQ,
  // SOPs, audit log, trash, and others). Their routes are untouched and they
  // are listed in PALETTE_ONLY below, so Ctrl/Cmd+K still finds them behind
  // the same role and module gates as the menu.
  //
  // CustomizableNav caches each user's layout and only APPENDS new hrefs, so a
  // regroup is invisible to anyone who has used the app until its VERSION is
  // bumped. It was, alongside this change.
  {
    title: "Home",
    items: [
      // A plain item now. It used to be a separate DashboardNavDropdown rendered
      // above the groups; the module kill-switch still hides it, because
      // moduleControls is checked for every item below.
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      // AINA Academy: role-based training (lib/academy). Each person sees only their own
      // progress. A Sidebar Access item (nav-access, 2026-12-12): Aina Admin can hide it per firm.
      { href: "/dashboard/academy", label: "AINA Academy", icon: School },
      // My Day was removed 2026-10-01 at the firm's request; /dashboard/command-center
      // now redirects here. Next Best Action was removed 2026-10-29 (the firm's
      // request) and redirects here too — do not put either back.
    ],
  },
  {
    title: "Work",
    items: [
      { href: "/dashboard/tasks", label: "Tasks", icon: ListChecks, module: "tasks" },
      // Everyone: it lists only what this person may decide. No count badge — that
      // would add nine lookups to every page.
      { href: "/dashboard/approvals", label: "Approvals", icon: Stamp },
      // Every WhatsApp conversation, the chat open beside it (lib/comms/whatsapp-inbox).
      { href: "/dashboard/whatsapp", label: "WhatsApp Chats", icon: MessageCircle, module: "broadcasts",
        caps: ["communication.send", "compliance.view", "investor.view.all", "reports.business"] },
      // The Daily Job Tracker was removed 2026-10-29 at the firm's request — do not put it back.
      { href: "/dashboard/review-meetings", label: "Meetings", icon: Presentation, module: "review_meetings",
        roles: ["owner", "rm", "branch_head", "back_office", "ops"], grant: ["review_meeting.manage.assigned"] },
      { href: "/dashboard/service-requests", label: "Service Requests", icon: LifeBuoy, module: "service_requests" },
      // One firm's module (Akshar Invest, 2026-11-26): the per-firm flag is its
      // only gate. Not in the nav-access catalog (lib/visitors/access.ts).
      { href: "/dashboard/visitors", label: "Visitor Register", icon: DoorOpen, flag: "visitorRegister" },
      // Likewise Couriers (Akshar Invest, 2026-11-27; lib/couriers/access.ts).
      { href: "/dashboard/couriers", label: "Couriers", icon: Truck, flag: "courierRegister" },
      // Likewise Daily Activities (Khushi Wealth, 2026-12-17; lib/daily-activities/access.ts).
      { href: "/dashboard/daily-activities", label: "Daily Activities", icon: ClipboardList, flag: "dailyActivities" },
      // Likewise Company Master (Akshar Invest, 2026-12-25; lib/company-master/access.ts).
      { href: "/dashboard/companies", label: "Company Master", icon: Building2, flag: "companyMaster" },
      // No "Operations" item: the Operations Dashboard lives in the Dashboard
      // dropdown like every role dashboard (removed from WORK 2026-10-01).
      // /dashboard/operations still redirects there for old links.
    ],
  },
  {
    title: "Clients",
    items: [
      { href: "/dashboard/leads", label: "Leads", icon: UserPlus, module: "lead_management",
        roles: ["owner", "marketing", "rm", "branch_head", "back_office", "ops", "compliance"], grant: ["lead.view.insurance"] },
      { href: "/dashboard/investors", label: "Clients", icon: Users, module: "client_master",
        roles: ["owner", "rm", "branch_head", "back_office", "ops", "compliance"], grant: ["investor.view.insurance"] },
      // An existing client who wants another product (lib/opportunities). Part
      // of the client record, so it is granted with Clients (NAV_PATH_ALIASES).
      { href: "/dashboard/opportunities", accessKey: "/dashboard/investors", label: "Opportunities", icon: Crosshair, module: "client_master",
        roles: ["owner", "rm", "branch_head", "back_office", "ops", "compliance"], grant: ["investor.view.insurance"] },
      { href: "/dashboard/families", label: "Families", icon: HeartHandshake, module: "family_mapping",
        roles: ["owner", "rm", "branch_head", "back_office", "ops", "compliance"] },
      { href: "/dashboard/risk-profiles", label: "Risk Profiles", icon: Gauge, module: "risk_profile",
        roles: ["owner", "compliance", "back_office", "ops", "rm"] },
      { href: "/dashboard/discovery", label: "Discovery (Fact-find)", icon: ClipboardList,
        roles: ["owner", "rm", "branch_head", "back_office", "ops", "compliance"] },
      { href: "/dashboard/support/feedback", label: "Client Feedback", icon: MessageSquare, module: "service_requests" },
    ],
  },
  {
    title: "Planning Tools",
    items: [
      { href: "/dashboard/calculators", label: "Calculators", icon: Calculator },
      { href: "/dashboard/goals", label: "Goals", icon: Target, module: "goal_planning",
        roles: ["owner", "rm", "branch_head", "back_office", "ops"] },
      { href: "/dashboard/financial-plans", label: "Financial Health Check", icon: ClipboardList, module: "goal_planning",
        roles: ["owner", "rm", "branch_head", "back_office", "ops", "compliance"] },
      { href: "/dashboard/proposals", label: "Proposals", icon: FileSignature, module: "proposals",
        roles: ["owner", "rm", "branch_head", "back_office", "ops", "compliance"] },
      // Life and General Insurance. Claims / Renewals / Protection-gap /
      // Commission are tabs inside each. Both keep the one Insurance grant.
      // The insurance team works here every day: without it in the roles a
      // firm with no Insurance folder gave them no sidebar way in at all.
      { href: "/dashboard/insurance/life", accessKey: INSURANCE_NAV_KEY, replaces: INSURANCE_NAV_KEY, label: "Life Insurance", icon: HeartPulse, module: "insurance",
        roles: ["owner", "rm", "branch_head", "back_office", "ops", "compliance", "insurance_team"] },
      { href: "/dashboard/insurance/general", accessKey: INSURANCE_NAV_KEY, replaces: INSURANCE_NAV_KEY, label: "General Insurance", icon: Umbrella, module: "insurance",
        roles: ["owner", "rm", "branch_head", "back_office", "ops", "compliance", "insurance_team"] },
    ],
  },
  {
    title: "Business",
    items: [
      // Rejections + At-risk are tabs inside the SIP module.
      { href: "/dashboard/sips", label: "SIP Book", icon: TrendingUp, module: "sip_tracker",
        roles: ["owner", "back_office", "ops", "rm", "branch_head", "compliance"] },
      { href: "/dashboard/transactions", label: "MF Transactions", icon: Repeat, module: "transactions",
        roles: ["owner", "back_office", "ops", "rm", "branch_head", "compliance"] },
      { href: "/dashboard/business-entries", label: "Business Entries", icon: Briefcase, module: "business_entries",
        roles: ["owner", "branch_head", "rm", "back_office", "ops"] },
      { href: "/dashboard/fixed-deposits", label: "Fixed Deposits", icon: Landmark,
        roles: ["owner", "branch_head", "rm", "back_office", "ops", "compliance"] },
      // Orders, SIPs, STPs, SWPs and mandates placed on NSE MF Invest (2026-12-16).
      { href: "/dashboard/nse-orders", label: "NSE Orders", icon: Shuffle, caps: ["nse.transact"] },
      // Daily brokerage + DMAT accounts — We Care's Zoho "Equity" module (2026-11-20).
      { href: "/dashboard/equity", label: "Equity desk", icon: LineChart, flag: "zohoImport",
        caps: ["equity.desk", "reports.business", "reports.manage"] },
      { href: "/dashboard/expected-inflows", label: "Expected Inflows", icon: IndianRupee,
        roles: ["owner", "branch_head", "rm", "back_office", "ops"] },
    ],
  },
  {
    title: "Insights",
    items: [
      { href: "/dashboard/reports", label: "Reports", icon: BarChart3, module: "reports", roles: ["owner", "branch_head", "compliance"],
        // Someone given "Business reports" gets Reports, whatever their role. At We Care (2027-01-01) not behind "All modules".
        orTicked: "reports.business", orTickedFlag: "reportsOwnOnly" },
      { href: "/dashboard/portfolio-intelligence", label: "Portfolio Insights", icon: PieChart, roles: ["owner", "branch_head", "compliance", "rm", "back_office", "ops"] },
      // The firm's own P&L and salary ledger: owner-confidential, never an RM's.
      { href: "/dashboard/finances", label: "Practice Finances", icon: Wallet, module: "reports", roles: ["owner", "compliance", "back_office"] },
      { href: "/dashboard/ai-assistant", label: "Aina Copilot", icon: Bot, module: "ai_assistant", beta: true },
    ],
  },
  // No "Automation" group: Automations, Message Templates and Communications
  // are set up by an admin, so since 2026-10-01 they live in Settings (cards in
  // SettingsDirectory) and in PALETTE_ONLY below for Ctrl/Cmd+K.
  {
    title: "Compliance",
    items: [
      // DDQ, SOPs, the audit log, legal registrations and sub-distributors are
      // in PALETTE_ONLY below: searchable with Ctrl/Cmd+K, not in the menu.
      // Compliance Center and Circulars were removed at the firm's request
      // (2026-10-07) — do not restore them; their addresses redirect.
      { href: "/dashboard/documents", label: "Documents", icon: FolderOpen, module: "documents", roles: ["owner", "compliance", "back_office", "ops", "rm", "branch_head"] },
    ],
  },
  {
    title: "Team",
    items: [
      // Team Members is Settings → "Team & roles" (and Ctrl/Cmd+K), not the menu.
      // Attendance and Leave are each person's OWN record, so they stay open to
      // everyone; the admin views (grid, settings, approvals) are gated in-page.
      { href: "/dashboard/attendance", label: "Attendance", icon: CalendarCheck },
      { href: "/dashboard/leave-applications", label: "Leave", icon: CalendarOff },
      // Payroll: amounts are owner-only unless granted (payroll.manage / payroll.view).
      { href: "/dashboard/payroll", label: "Payroll", icon: Wallet, caps: ["payroll.manage", "payroll.view"] },
      // Each person's own payslips.
      { href: "/dashboard/my-pay", label: "My pay", icon: ReceiptText },
      { href: "/dashboard/induction", label: "Induction", icon: GraduationCap },
      // The record of trainings attended and planned. Those who keep it see the team; everyone else, their own (lib/trainings/access).
      { href: "/dashboard/trainings", label: "Team Trainings", icon: BookOpenCheck },
      { href: "/dashboard/announcements", label: "Announcements", icon: BellRing },
      // Two checks on your own practice (2026-12-12): what an hour is worth, and the team a goal needs.
      { href: "/dashboard/evaluation", label: "Evaluation", icon: Hourglass, roles: ["owner", "branch_head"] },
      // Who is using the CRM (2026-12-16): logins, open work and data gaps per
      // person. The page scopes a branch head to their branch (lib/team-usage).
      { href: "/dashboard/team-usage", label: "Team Usage", icon: Activity, roles: ["owner", "branch_head"] },
    ],
  },
  {
    // Working ON the firm (The E-Myth Revisited, 2026-10-08): the systems map,
    // positions, the service promise, measures and the strategic objective
    // (all under /dashboard/practice), and the operations manual — the SOP
    // library, now open to everyone because an SOP nobody can find is no SOP.
    title: "Practice",
    items: [
      { href: "/dashboard/practice", label: "Practice Systems", icon: Network,
        roles: ["owner", "branch_head", "compliance"] },
      { href: "/dashboard/sops", label: "Operations Manual", icon: ScrollText },
    ],
  },
  {
    // Configure-once reference data and back-office tooling. Shown only to the
    // people who run the back office, and collapsed unless you are on one of
    // its pages. The pages keep their own guards; this only trims the menu.
    title: "Data & Admin",
    items: [
      { href: "/dashboard/rta-imports", label: "RTA File Imports", icon: FolderArchive, module: "transactions", roles: DATA_ADMIN_ROLES },
      { href: "/dashboard/reconciliation", label: "Holdings Reconciliation", icon: Scale, module: "transactions", roles: DATA_ADMIN_ROLES },
      { href: "/dashboard/commission-reconciliation", label: "Brokerage Reconciliation", icon: CreditCard, module: "reports", roles: DATA_ADMIN_ROLES },
      // Scheme Master and AMC Empanelments are master data: Settings → Clients &
      // onboarding (and Ctrl/Cmd+K), not the menu.
      { href: "/dashboard/duplicates", label: "Find Duplicates", icon: CopyCheck, roles: DATA_ADMIN_ROLES },
      { href: "/dashboard/activities", label: "Activity Log", icon: PhoneCall, roles: DATA_ADMIN_ROLES },
      // Everyone else still reaches their own profile from the avatar menu.
      { href: "/dashboard/settings", label: "Settings", icon: Settings, roles: DATA_ADMIN_ROLES },
    ],
  },
];

/**
 * One Insurance folder (per-firm flag "insuranceFolder"; Investment Options,
 * 2026-11-27): the policy register leaves Planning Tools and every insurance
 * page gets its own item in an "Insurance" group after Business — the pages
 * that are otherwise tabs inside the register. Same hrefs, module and access
 * keys as before (nav-access.ts already lists all five), so firm and person
 * grants apply unchanged. The insurance team sees the folder too; the old
 * single item left them out. Labels are the pages' H1s ("Insurance Policies"
 * is the register's title under this flag).
 */
const INSURANCE_ROLES = ["owner", "rm", "branch_head", "back_office", "ops", "compliance", "insurance_team"];
const INSURANCE_FOLDER: NavSection = {
  title: "Insurance",
  items: [
    { href: "/dashboard/insurance/life", accessKey: INSURANCE_NAV_KEY, replaces: INSURANCE_NAV_KEY, label: "Life Insurance", icon: HeartPulse, module: "insurance", roles: INSURANCE_ROLES, movedFrom: "Planning Tools" },
    { href: "/dashboard/insurance/general", accessKey: INSURANCE_NAV_KEY, replaces: INSURANCE_NAV_KEY, label: "General Insurance", icon: Umbrella, module: "insurance", roles: INSURANCE_ROLES, movedFrom: "Planning Tools" },
    { href: "/dashboard/insurance/renewals", label: "Insurance Renewals", icon: CalendarClock, module: "insurance", roles: INSURANCE_ROLES },
    { href: RFQ_HREF, accessKey: INSURANCE_NAV_KEY, label: "RFQs", icon: FileQuestion, module: "insurance", roles: INSURANCE_ROLES, caps: ["insurance.quotes.view"], flag: "insuranceRfq" },
    { href: QUOTATIONS_HREF, accessKey: INSURANCE_NAV_KEY, label: "Quotations", icon: FileSignature, module: "insurance", roles: INSURANCE_ROLES, caps: ["insurance.quotes.view"], flag: "insuranceRfq" },
    { href: "/dashboard/insurance-claims", label: "Insurance Claims", icon: FileText, module: "insurance", roles: INSURANCE_ROLES, caps: ["insurance.claims.view"] },
    { href: "/dashboard/insurance/protection-gap", label: "Protection-Gap Radar", icon: ShieldAlert, module: "insurance", roles: INSURANCE_ROLES },
    { href: "/dashboard/insurance/commission", label: "Insurance Commission", icon: IndianRupee, module: "insurance", roles: INSURANCE_ROLES, caps: ["insurance.commission.view"] },
    { href: "/dashboard/reports/insurance", accessKey: INSURANCE_NAV_KEY, label: "Insurance Reports", icon: BarChart3, module: "insurance", roles: INSURANCE_ROLES, caps: ["reports.insurance", "reports.business", "reports.manage"], flag: "insuranceReports" },
  ],
};

/** One item for every policy, where a firm keeps one list (lib/insurance/one-policy-list.ts). */
const POLICIES_ITEM: NavItem = {
  href: POLICIES_HREF, accessKey: INSURANCE_NAV_KEY, replaces: POLICY_SIDES, label: "Policies", icon: Shield, module: "insurance", roles: INSURANCE_ROLES, movedFrom: "Planning Tools",
};

/** NAV with the Insurance folder in place of the two items under Planning Tools. */
function navWithInsuranceFolder(nav: NavSection[], oneList: boolean): NavSection[] {
  const folder = oneList
    ? { ...INSURANCE_FOLDER, items: [POLICIES_ITEM, ...INSURANCE_FOLDER.items.filter((i) => !POLICY_SIDES.includes(i.href))] }
    : INSURANCE_FOLDER;
  const out: NavSection[] = [];
  for (const section of nav) {
    out.push({ ...section, items: section.items.filter((i) => i.accessKey !== INSURANCE_NAV_KEY)
      // The insurance desk keeps its clients' papers in Documents too.
      .map((i) => (oneList && i.href === "/dashboard/documents" ? { ...i, roles: [...(i.roles ?? []), "insurance_team"] } : i)) });
    if (section.title === "Business") out.push(folder);
  }
  return out;
}

/**
 * Pages that left the sidebar in the ten-group layout but must stay findable.
 * The Ctrl/Cmd+K palette searches these alongside NAV, filtered by exactly the
 * same rules, so nobody finds a page here that the menu would have hidden.
 * Labels are the pages' own H1s, which is what a user types.
 */
const PALETTE_ONLY: NavSection[] = [
  {
    title: "Home",
    items: [
      // The dashboard dropdown's footer links, findable with Ctrl/Cmd+K too.
      { href: "/dashboard/manage", label: "Manage dashboards", icon: LayoutDashboard },
      { href: "/dashboard/new", label: "New dashboard", icon: LayoutDashboard },
    ],
  },
  {
    title: "Automation",
    items: [
      { href: "/dashboard/automations/actions", accessKey: "/dashboard/workflows/actions", label: "Automation Actions", icon: Zap, module: "automation_workflows" },
      { href: "/dashboard/automations/history", accessKey: "/dashboard/workflows/runs", label: "Automation Run History", icon: Activity, module: "automation_workflows",
        roles: ["owner", "compliance", "back_office", "ops"] },
      { href: "/dashboard/campaigns", label: "Marketing Campaigns", icon: Megaphone, module: "marketing_campaigns", roles: ["owner", "marketing"] },
      // These four open from Settings; same access rules as when they were in the menu.
      { href: "/dashboard/communications", label: "Communications", icon: MessageSquare, module: "broadcasts" },
      { href: "/dashboard/automations", accessKey: "/dashboard/workflows/rules", label: "Automations", icon: Workflow, module: "automation_workflows" },
      { href: "/dashboard/templates", label: "Message Templates", icon: LayoutTemplate, module: "broadcasts" },
    ],
  },
  {
    title: "Team",
    items: [
      { href: "/dashboard/employees", label: "Team Members", icon: UserCog, module: "employees", roles: ["owner", "branch_head"] },
    ],
  },
  {
    title: "Compliance",
    items: [
      { href: "/dashboard/compliance", label: "Compliance & DDQ readiness", icon: FileCheck, module: "ddq", roles: ["owner", "compliance"] },
      { href: "/dashboard/audit-log", label: "Audit log", icon: ClipboardCheck, module: "audit_log", roles: ["owner", "compliance"] },
      { href: "/dashboard/privacy-requests", label: "Privacy requests", icon: ShieldCheck, roles: ["owner", "compliance"] },
      { href: "/dashboard/data-breaches", label: "Data breaches", icon: ShieldAlert, roles: ["owner", "compliance"] },
      { href: "/dashboard/legal-registrations", label: "Legal registrations", icon: Stamp, roles: ["owner", "compliance"] },
      { href: "/dashboard/sub-distributors", label: "Sub-distributors", icon: Network, roles: ["owner", "compliance"] },
    ],
  },
  {
    title: "Data & Admin",
    items: [
      { href: "/dashboard/product-offerings", label: "Products & services offered", icon: Package, roles: ["owner", "compliance"] },
      { href: "/dashboard/merge-clients", label: "Merge Clients", icon: Copy, caps: ["investor.merge"] },
      { href: "/dashboard/data-cleanup", label: "Data Clean-up", icon: Sparkles, roles: ["owner"] },
      { href: "/dashboard/trash", label: "Trash", icon: Trash2, roles: ["owner", "compliance"] },
      { href: "/dashboard/schemes", label: "Scheme Master", icon: Boxes, roles: DATA_ADMIN_ROLES, orTicked: "scheme.add" },
      { href: "/dashboard/agencies", accessKey: INSURANCE_NAV_KEY, label: "Agency Master", icon: Briefcase, module: "insurance", roles: INSURANCE_ROLES },
      { href: "/dashboard/settings/company-master", accessKey: INSURANCE_NAV_KEY, label: "Company master", icon: Building2, module: "insurance", roles: INSURANCE_ROLES },
      { href: "/dashboard/amc-empanelments", label: "AMC Empanelments", icon: Building2, roles: DATA_ADMIN_ROLES },
    ],
  },
];

function NavBlockedNotice() {
  return (
    <div className="max-w-lg mx-auto mt-12 card-elevated p-10 text-center">
      <div className="size-16 mx-auto rounded-2xl bg-amber-100 grid place-items-center shadow-md">
        <Lock className="size-8 text-amber-600" />
      </div>
      <h1 className="text-2xl font-bold mt-5 tracking-tight">Section not available</h1>
      <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
        This module isn&apos;t enabled for your account. Ask your firm owner (or AINA) to grant access.
      </p>
      <Link href="/dashboard" className="btn-primary mt-6 inline-flex">
        Back to dashboard
      </Link>
    </div>
  );
}

/**
 * The firm's row, read ONCE per request: generateMetadata (tab title, favicon)
 * and the layout (logo, theme, name) both need it, and each used to open its
 * own transaction for it. React cache() shares the result within a request.
 */
const getShellTenant = cache(async (tenantId: string) =>
  withTenant(tenantId, async (tx) => {
    const [t] = await tx.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    return t;
  })
);

export async function generateMetadata(): Promise<Metadata> {
  // Per-tenant favicon + browser-tab title. Wrapped in try/catch so a metadata
  // hiccup (e.g. no session) never takes down the dashboard render.
  try {
    const session = await requireSession();
    const branding = await getShellTenant(session.tenantId);
    const icon = pickLogo(branding, "favicon");
    return {
      title: branding?.displayName ? `${branding.displayName} — CRM` : undefined,
      icons: icon ? { icon } : undefined,
    };
  } catch {
    return {};
  }
}

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await requirePageSession();
  const license = await loadTenantLicense(session.tenantId, session.roles);
  // Brand-new tenant that hasn't chosen/paid for a plan yet — send them to
  // plan selection, never the dashboard.
  if (license.needsOnboarding) {
    redirect("/onboarding/choose-plan");
  }
  // Admin → MFD sidebar access: the exact set of nav hrefs the firm can open
  // (the platform admin's explicit grant, else the package-module default).
  const tenantAllowedSet = new Set(
    tenantAccessibleNavKeys({
      allowedNav: license.allowedNav,
      enabledModules: license.enabledModules,
      enabledFeatures: license.enabledFeatures,
    })
  );

  // Read the current path from the middleware-set header so we can carve out
  // billing + support pages while the rest of the dashboard is restricted.
  const reqHeaders = await headers();
  const pathname = reqHeaders.get("x-pathname") ?? "";
  const pathAllowed = isPathAllowedWhenRestricted(pathname);

  // A firm that bought online finishes the setup wizard (firm details, Terms,
  // the NDA) before the CRM opens; a firm with a NEW Terms / NDA version
  // accepts it first (the owner — others carry on). Billing and Support stay
  // open throughout (lib/legal/documents.ts).
  if (!license.isRestricted && !session.isPlatformAdmin) {
    const gate = await onboardingGate(session.tenantId);
    const mustGo =
      gate.mode === "setup" || (gate.mode === "reaccept" && can(session.roles, "settings.billing", session.permissions));
    if (mustGo && !isPathAllowedDuringSetup(pathname)) redirect("/onboarding/setup");
  }

  const tenantP = getShellTenant(session.tenantId);
  const { userModules, avatarUrl, twoFaEnabled, navBadges, branchList, firmLayoutRows, firmMenu } = await withTenant(session.tenantId, async (tx) => {
    // Per-user sidebar module grant (Module-19). null = inherit all tenant modules.
    const [u] = await tx
      .select({ enabledModules: users.enabledModules, avatarUrl: users.avatarUrl, twoFaEnabled: users.twoFaEnabled })
      .from(users)
      .where(eq(users.id, session.userId))
      .limit(1);
    // Sidebar count badges -- ONLY where the reader has something to act on:
    // their overdue tasks, the service requests waiting on them, and leave
    // they can approve. Everything else is noise that trains people to ignore
    // badges. This layout wraps every page, so the counts run in ONE statement
    // in its own savepoint and fall back to 0 rather than taking the app down
    // (they used to be three statements in three savepoints: ~9 round trips).
    const isLeaveApprover = session.roles.some((r) => r === "owner" || r === "branch_head");
    const srSeeAll = can(session.roles, "service_request.view.all", session.permissions);
    const badges = await tx
      .transaction(async (sp) => sp.execute(sql`
        SELECT
          -- Overdue tasks assigned to ME or shared with me — overdue as defined
          -- in lib/metrics/tasks.ts.
          (SELECT count(*)::int FROM tasks t
            WHERE t.tenant_id = ${session.tenantId}::uuid
              AND ${worksOnSql(session.userId, "t")}
              AND ${overdueTaskSql("t")}) AS tasks_overdue,
          -- waiting_customer is excluded on purpose: the ball is in the client's court.
          (SELECT count(*)::int FROM service_requests
            WHERE tenant_id = ${session.tenantId}::uuid
              AND status IN ('open', 'in_progress', 'escalated')
              AND ${srSeeAll ? sql`TRUE` : sql`assigned_to_user_id = ${session.userId}::uuid`}) AS sr_open,
          -- Only managers approve leave, and never their own -- so nobody else
          -- is shown a count they can do nothing about.
          ${isLeaveApprover
            ? sql`(SELECT count(*)::int FROM leave_applications
                    WHERE tenant_id = ${session.tenantId}::uuid
                      AND status = 'requested'
                      AND employee_user_id <> ${session.userId}::uuid)`
            : sql`0`} AS leave_pending`))
      .then((r) => r.rows[0] as { tasks_overdue?: number; sr_open?: number; leave_pending?: number } | undefined)
      .catch(() => undefined);
    const tasksOverdue = Number(badges?.tasks_overdue ?? 0);
    const srOpen = Number(badges?.sr_open ?? 0);
    const leavePending = Number(badges?.leave_pending ?? 0);

    // "Switch branch" opens the firm cockpit for one branch, so only a viewer of
    // the firm cockpit is offered it. Own savepoint: a failure hides the item,
    // it never takes the layout down.
    const branchList: { id: string; name: string }[] = can(session.roles, "dashboard.view.owner", session.permissions)
      ? await tx
          .transaction(async (sp) =>
            sp.execute(sql`SELECT id, name FROM branches WHERE tenant_id = ${session.tenantId}::uuid ORDER BY name`)
          )
          .then((r) => (r.rows as { id: string; name: string | null }[]).map((b) => ({ id: String(b.id), name: b.name ?? "—" })))
          .catch(() => [])
      : [];

    // Firm-wide layout defaults (owner-set) — injected as a global so the
    // RelatedLists + ColumnManager components can use them as the fallback
    // before a user personalizes (their own localStorage choice still wins).
    // Read in this transaction rather than a second one.
    const firmLayoutRows = await tx
      .select({ moduleKey: tenantUiLayouts.moduleKey, kind: tenantUiLayouts.kind, data: tenantUiLayouts.data })
      .from(tenantUiLayouts)
      .where(eq(tenantUiLayouts.tenantId, session.tenantId));

    // The firm's short-menu lists (Settings → Menu by role). Only someone who
    // gets a short menu needs them; a failure falls back to the defaults.
    const firmMenu: FirmMenuSettings | null = session.roles.includes("owner") ? null : await loadFirmMenu(tx, session.tenantId);

    return {
      firmMenu,
      firmLayoutRows,
      userModules: (u?.enabledModules as string[] | null) ?? null,
      avatarUrl: (u?.avatarUrl as string | null) ?? null,
      twoFaEnabled: !!u?.twoFaEnabled,
      branchList,
      navBadges: {
        "/dashboard/tasks": tasksOverdue,
        "/dashboard/service-requests": srOpen,
        "/dashboard/leave-applications": leavePending,
      } as Record<string, number>,
      // Published release notes this user hasn't opened yet — drives the
      // "what's new" sparkle badge so shipped features get discovered.
    };
  });

  const tenant = await tenantP;
  // The firm requires two-factor sign-in (tenants.require_2fa): someone signed
  // in before it was switched on, without 2FA, is sent to set it up first.
  // New sign-ins never get this far — /api/auth/login makes them enrol.
  if (tenant?.require2fa && !twoFaEnabled && !pathname.startsWith("/dashboard/settings/security")) {
    redirect("/dashboard/settings/security?required=1");
  }
  const firmLayoutMap: Record<string, Record<string, any>> = {};
  for (const r of firmLayoutRows) (firmLayoutMap[r.moduleKey] ??= {})[r.kind] = r.data;
  const layoutAdmin = can(session.roles, "settings.users", session.permissions);

  // Global "+ Add" (spec 23). Gated here on the SERVER so the capability matrix
  // never reaches the browser and nobody is offered an action that would 403.
  const perms = session.permissions;
  const cap = (c: Parameters<typeof can>[1]) => can(session.roles, c, perms);
  const canLogActivity = cap("investor.note.add") || cap("lead.edit.all") || cap("lead.edit.assigned");
  const quickAddItems: QuickAddItem[] = [
    // First: the thing an RM does most often. Opens the Log activity drawer with
    // a client / lead picker in place (ActivityLauncher) — no page to find first.
    { label: "Log a call", href: "#log-call", hint: "Call, WhatsApp, visit or note", action: "log-activity" as const, show: canLogActivity },
    { label: "Lead", href: "/dashboard/leads/new", show: cap("lead.edit.all") || cap("lead.edit.assigned") },
    { label: "Client", href: "/dashboard/investors/new", show: cap("investor.edit.all") || cap("investor.edit.assigned") },
    { label: "Family", href: "/dashboard/families/new", show: cap("family.create") },
    { label: "Task", href: "/dashboard/tasks/new", show: cap("task.edit.all") || cap("task.edit.assigned") },
    { label: "Meeting", href: "/dashboard/review-meetings/new", show: cap("review_meeting.manage.all") || cap("review_meeting.manage.assigned") },
    { label: "SIP", href: "/dashboard/sips/new", show: cap("transactions.execute") },
    // There is no manual transaction form — the book is built from registrar
    // files — so this points at the real entry path rather than a dead link.
    { label: "Transactions", href: "/dashboard/transactions/import", hint: "Import from an RTA file", show: cap("transactions.execute") },
    { label: "Proposal", href: "/dashboard/proposals/new", show: cap("proposal.write") },
    { label: "Insurance policy", href: "/dashboard/insurance/new", show: cap("insurance.write") },
    { label: "Service query", href: "/dashboard/service-requests/new", show: cap("service_request.manage") },
    // The note on the client's own page (Notes tab) is still the long-form one;
    // a quick note is "Log a call" above with type Note.
    { label: "Note", href: "/dashboard/investors", hint: "Pick a client to add a note", show: cap("investor.note.add") },
  ]
    .filter((i) => i.show)
    .map(({ label, href, hint, action }) => ({ label, href, hint, action }));

  // Sidebar badge uses the square icon variant, falling back to monogram → full
  // logo so a firm that only uploaded a wide logo still gets a sensible badge.
  const sidebarLogo = pickLogo(tenant, "icon");

  // MFD → team sidebar gate. Owners always see the full firm set; everyone else
  // is limited to the items the owner granted them (a subset of the firm's).
  const isOwnerUser = session.roles.includes("owner");

  // Enforce nav/module access SERVER-SIDE, not just by hiding the sidebar item:
  // if the requested page belongs to a module the firm (or this team member)
  // wasn't granted, block the render. (Audit: UI-only gating was bypassable by
  // typing the URL directly.)
  const gatedKey = gatedNavKeyForPath(pathname);
  // The short menu (lib/nav/short-menu.ts): items outside this person's role
  // list wait under "All modules". null = the full menu (the owner). A role set
  // to "only these modules" has no "All modules", and the rest does not open.
  const deskOn = license.featureFlags?.[INSURANCE_DESK_FLAG] === true;
  const menuSettings = withInsuranceDesk(firmMenu, deskOn);
  const shortSet = shortMenuFor(session.roles, menuSettings);
  const navSections = license.featureFlags?.[INSURANCE_FOLDER_FLAG] === true ? navWithInsuranceFolder(NAV, deskOn) : NAV;
  const onlyKeys = shortSet && onlyTheirModules(session.roles, menuSettings)
    ? new Set(navSections.flatMap((s) => s.items).filter((i) => shortSet.has(i.href)).map((i) => i.accessKey ?? i.href))
    : null;
  const navBlocked =
    gatedKey !== null &&
    (!tenantAllowedSet.has(gatedKey) ||
      (onlyKeys !== null && !onlyKeys.has(gatedKey)) ||
      (!isOwnerUser && userModules !== null && !userModules.includes(gatedKey)));

  // Per-tenant white-label theme: override the brand CSS variables from the
  // firm's chosen primary/accent colours (Settings → Appearance). Empty string
  // when the tenant uses the stock AINA palette, so we inject nothing.
  const themeCss = buildTenantThemeCss(
    tenant?.primaryColor,
    (tenant as any)?.secondaryColor,
    (tenant as any)?.textColor,
    (tenant as any)?.hoverColor,
    (tenant as any)?.fontFamily,
    (tenant as any)?.uiDensity
  );

  // Global module controls (platform admin): 'disabled' hides a module for every
  // tenant; 'beta' shows a Beta tag. Loaded from platform_settings('modules').
  const moduleControls = await loadModuleControls();

  // /dashboard is where every login lands, so it must ALWAYS be in the sidebar.
  // It is an ordinary NAV item now, and that still holds: it carries no roles,
  // and it is not in the nav-access gating catalog, so the only thing that can
  // hide it is the platform Module Control kill-switch below. (An earlier
  // version also required a "dashboards" module grant, and every firm on an
  // explicit nav grant silently lost its Dashboard link.)

  const amounts = seesAmounts(session);
  const isTicked = (i: NavItem) =>
    !!i.orTicked && !!session.permissions?.includes(i.orTicked);
  const canSee = (i: NavItem) => {
    const key = i.accessKey ?? i.href;
    // Platform kill-switch — a globally-disabled sidebar item is hidden for
    // everyone, whether it is switched off by its own href or its access key.
    if (moduleControls[key] === "disabled" || moduleControls[i.href] === "disabled") return false;
    const ticked = isTicked(i);
    if (i.roles && !ticked && !session.roles.some((r) => i.roles!.includes(r) || r === "owner")
      && !i.grant?.some((c) => can(session.roles, c, session.permissions))) return false;
    if (i.caps && !i.caps.some((c) => can(session.roles, c, session.permissions))) return false;
    if (!amounts && isMoneyPath(i.href)) return false;
    if (i.flag && license.featureFlags?.[i.flag] !== true) return false;
    if (isGatableNav(key)) {
      // Admin → MFD: the firm must have access to this sidebar item.
      if (!tenantAllowedSet.has(key)) return false;
      // MFD → team: owners see all; others limited to their granted items.
      if (!isOwnerUser && userModules && !userModules.includes(key)) return false;
    }
    return true;
  };
  const visible = navSections.map((section) => ({ ...section, items: section.items.filter((i) => canSee(i) && (!onlyKeys || shortSet!.has(i.href))) }))
    .filter((s) => s.items.length > 0);

  // Flatten the role/module-filtered nav into items the client CustomizableNav
  // can reorder/regroup. Pass the icon by NAME (lucide displayName) — a string —
  // not a pre-rendered element, so React never tries to serialize a lucide
  // component across the RSC boundary. The section title is the default group.
  const flatNavItems: NavItemData[] = visible.flatMap((section) =>
    section.items.map((item) => ({
      href: item.href,
      label: item.label,
      iconName: (item.icon?.displayName || item.icon?.name || "") as string,
      defaultGroup: section.title,
      badge: navBadges[item.href] > 0 ? navBadges[item.href] : undefined,
      beta: !!item.beta || moduleControls[item.accessKey ?? item.href] === "beta",
      ...(item.movedFrom ? { movedFrom: item.movedFrom } : {}),
      ...(item.replaces ? { replaces: item.replaces } : {}),
      ...(shortSet && !shortSet.has(item.href) && !(item.orTickedFlag && license.featureFlags?.[item.orTickedFlag] === true && isTicked(item)) ? { more: true } : {}),
    }))
  );
  // The palette searches the menu plus the pages that left it.
  const paletteNavItems: NavItemData[] = [
    ...flatNavItems,
    ...PALETTE_ONLY.flatMap((section) =>
      section.items.filter((i) => canSee(i) && (!onlyKeys || onlyKeys.has(i.accessKey ?? i.href))).map((item) => ({
        href: item.href,
        label: item.label,
        iconName: (item.icon?.displayName || item.icon?.name || "") as string,
        defaultGroup: section.title,
      }))
    ),
  ];


  // Only a multi-branch firm has anything to switch between.
  const profileBranches = branchList.length > 1 ? branchList : null;

  const roleLabel = primaryRoleLabel(session.roles);

  const initials = session.name
    .split(" ")
    .map((n) => n[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  // Sidebar inner content — brand header + nav + user card. Rendered in BOTH
  // the desktop aside and the mobile drawer (MobileNav), so the navigation has
  // a single source of truth and never drifts between the two.
  const sidebarInner = (
    <>
        {/* Brand header — part of the brand-shaded sidebar; the logo sits on a white tile. */}
        <div className="border-b border-border bg-card">
          <div className="sidebar-brand-row px-5 h-16 flex items-center gap-3">
            {tenant ? (
              <>
                {sidebarLogo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={sidebarLogo}
                    alt="logo"
                    className="size-10 rounded-xl bg-white ring-1 ring-border object-cover"
                  />
                ) : (
                  <div
                    className="size-10 rounded-xl bg-white text-brand-navy grid place-items-center text-lg font-extrabold ring-1 ring-border"
                    style={tenant.primaryColor ? { color: tenant.primaryColor } : {}}
                  >
                    {(tenant.displayName ?? "A").charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="sidebar-brand-text min-w-0">
                  <div className="font-semibold tracking-tight truncate text-sm leading-tight text-foreground">
                    {tenant.displayName ?? "Aina CRM"}
                  </div>
                  <div className="mt-0.5 inline-flex items-center gap-1 text-2xs text-muted-foreground font-mono">
                    <span className="size-1.5 rounded-full bg-emerald-500" />
                    <span className="truncate">{tenant.arn ?? "—"}</span>
                  </div>
                </div>
              </>
            ) : (
              // No tenant context → product default: the Aina wordmark on a white card.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src="/aina-wordmark.png"
                alt="Aina CRM"
                className="h-8 w-auto"
              />
            )}
          </div>
        </div>

        {/* Nav — searchable, user-personalizable (reorder + custom groups) */}
        <CustomizableNav
          items={flatNavItems}
          storageKey={`aina:nav:${session.userId}`}
        />

    </>
  );

  return (
    <ToastProvider>
    <ConfirmProvider>
    <SeesAmountsProvider allowed={can(session.roles, "investor.amounts.view", session.permissions)}>
    <CanDeleteProvider allowed={can(session.roles, "records.delete", session.permissions)}>
    <FirmFlagsProvider flags={{
      ...Object.fromEntries(TASK_FORM_FLAGS.map((k) => [k, license.featureFlags?.[k] === true])),
      [ENTRY_STATUS_FLAG]: license.featureFlags?.[ENTRY_STATUS_FLAG] === true,
      [NOMINEE_IDENTITY_FLAG]: license.featureFlags?.[NOMINEE_IDENTITY_FLAG] === true,
      [TASK_ALL_WORK_STATUS_FLAG]: workScopeOf(license.featureFlags) === "all",
      [NOMINEE_FOUR_ID_TYPES_FLAG]: license.featureFlags?.[NOMINEE_FOUR_ID_TYPES_FLAG] === true,
      [COMMISSION_FLOW_FLAG]: license.featureFlags?.[COMMISSION_FLOW_FLAG] === true,
      [POLICY_CARE_FLAG]: license.featureFlags?.[POLICY_CARE_FLAG] === true,
      [INSURANCE_LEADS_FLAG]: license.featureFlags?.[INSURANCE_LEADS_FLAG] === true,
      [REPORT_EVERYONE_FLAG]: license.featureFlags?.[REPORT_EVERYONE_FLAG] === true,
      insuranceBin: license.featureFlags?.insuranceBin === true,
      [PREMIUM_YEARS_FLAG]: license.featureFlags?.[PREMIUM_YEARS_FLAG] === true,
      [POLICY_BASIS_FLAG]: license.featureFlags?.[POLICY_BASIS_FLAG] === true,
      [MEMBERS_FROM_CLIENTS_FLAG]: license.featureFlags?.[MEMBERS_FROM_CLIENTS_FLAG] === true,
      [PROPOSER_FROM_CLIENT_FLAG]: license.featureFlags?.[PROPOSER_FROM_CLIENT_FLAG] === true,
      [TASK_BOARD_BLOCKED_LAST_FLAG]: license.featureFlags?.[TASK_BOARD_BLOCKED_LAST_FLAG] === true,
      [TASK_MIS_FLAG]: license.featureFlags?.[TASK_MIS_FLAG] === true,
      [TEAMS_MEETINGS_FLAG]: license.featureFlags?.[TEAMS_MEETINGS_FLAG] === true,
      [MANUAL_SUB_TASKS_FLAG]: license.featureFlags?.[MANUAL_SUB_TASKS_FLAG] === true,
      [OWN_STEP_FLAG]: license.featureFlags?.[OWN_STEP_FLAG] === true,
      [PROPOSAL_PORTFOLIO_FLAG]: license.featureFlags?.[PROPOSAL_PORTFOLIO_FLAG] === true,
      [TASK_CLIENT_COLUMN_FIRST_FLAG]: license.featureFlags?.[TASK_CLIENT_COLUMN_FIRST_FLAG] === true,
      [TASK_TIMES_FLAG]: license.featureFlags?.[TASK_TIMES_FLAG] === true,
      [TASK_ASSIGN_TO_FLAG]: license.featureFlags?.[TASK_ASSIGN_TO_FLAG] === true,
      [TASK_CLEAR_DESCRIPTION_FLAG]: license.featureFlags?.[TASK_CLEAR_DESCRIPTION_FLAG] === true,
      [MEETING_REMINDERS_FLAG]: license.featureFlags?.[MEETING_REMINDERS_FLAG] === true,
      [FAMILY_MEETING_FLAG]: license.featureFlags?.[FAMILY_MEETING_FLAG] === true,
      [CLIENT_GSTIN_FLAG]: license.featureFlags?.[CLIENT_GSTIN_FLAG] === true,
      [NO_FOLLOW_UP_MEETING_FLAG]: license.featureFlags?.[NO_FOLLOW_UP_MEETING_FLAG] === true,
    }}>
      {/* Per-tenant theme override — re-declares the brand CSS variables on
          :root. Rendered after globals.css in document order, so it wins. */}
      {themeCss && (
        <style id="tenant-theme" dangerouslySetInnerHTML={{ __html: themeCss }} />
      )}
      {/* Firm-wide layout defaults + whether this user can save them. Read
          synchronously by RelatedLists/ColumnManager — no extra fetch, no flash. */}
      <script
        dangerouslySetInnerHTML={{
          __html: `window.__AINA_FIRM_LAYOUTS__=${JSON.stringify(firmLayoutMap)};window.__AINA_LAYOUT_ADMIN__=${layoutAdmin ? "true" : "false"};`,
        }}
      />
    {/* h-screen + overflow-hidden on the outer wrapper means the page itself
        never scrolls — the sidebar and the main pane each get their own
        scrollbar from the `overflow-y-auto` they already declare. Print mode
        reverts to block flow so the whole document prints in one stream.

        `relative` here and on <main> is what makes that hold. An absolutely
        positioned element with no positioned ancestor (an `sr-only` label is
        one) is placed against the BODY, so overflow-hidden here never clipped
        it: one such label deep in a dashboard made the document 6,741px tall,
        and the window scrolled the whole shell away into blank space.

        Every container below that has element children is a ShellBox, not a
        plain <div>/<main>: a plain one throws React error #418 and re-renders
        the whole page whenever the browser hydrates before the server has
        finished streaming. ShellBox.tsx explains why. */}
    <ShellBox className="relative h-screen flex bg-background overflow-hidden print:static print:block print:h-auto print:overflow-visible">
      {/* ───────────── Desktop sidebar (hidden below lg — mobile uses drawer) ─────────────
          Hover-expand + click-to-pin icon rail. State lives in DesktopSidebar. */}
      <DesktopSidebar>{sidebarInner}</DesktopSidebar>

      {/* ────────────────────────── Main ────────────────────────── */}
      {/* h-full + overflow-y-auto = independent scroll, sticky topbar stays
          pinned inside this pane (not at viewport top). */}
      <ShellBox as="main" id="main-content" tabIndex={-1} className="relative flex-1 min-w-0 h-full overflow-y-auto print:static print:overflow-visible print:h-auto">
        {/* Topbar — glass, sticky; hidden when printing */}
        <ShellBox className="sticky top-0 z-40 border-b border-border bg-card px-4 sm:px-6 h-16 flex items-center gap-3 sm:gap-4 print:hidden">
          <ShellBox className="flex items-center gap-3 min-w-0">
            {/* Mobile hamburger — opens the nav drawer (shares sidebarInner).
                Firm name + ARN live in the sidebar header only (no duplication). */}
            <MobileNav>{sidebarInner}</MobileNav>
            <BackButton />
          </ShellBox>
          {/* Reference: a bounded grey search pill, not a full-width bar. */}
          <ShellBox data-tour="global-search" className="flex-1 min-w-0 flex max-w-md">
            {!license.isRestricted && <GlobalSearch />}
          </ShellBox>
          <ShellBox className="ml-auto flex items-center gap-2 sm:gap-3 text-sm">
            <QuickAdd items={quickAddItems} />
            {/* Convenience icons collapse on phones — everything stays reachable
                (help via its page, birthdays via My Day, two-factor via the
                avatar menu). */}
            <ShellBox className="hidden sm:flex items-center gap-3">
            {/* "What's new" is inside this menu now: four icons, not five. */}
            <CalendarShortcut />
            <HelpMenu />
            <BirthdayBell />
            </ShellBox>
            {!license.isRestricted && can(session.roles, "chat.use", session.permissions) && (
              <ShellBox as="span" className="inline-flex">
                <TeamChat userId={session.userId} />
              </ShellBox>
            )}
            <ShellBox as="span" data-tour="notifications" className="inline-flex">
              <NotificationBell />
            </ShellBox>
            <span className="hidden sm:block h-6 w-px bg-border mx-0.5" />
            <ProfileMenu
              twoFaEnabled={twoFaEnabled}
              branches={profileBranches}
              name={session.name}
              email={session.email}
              roleLabel={roleLabel}
              initials={initials}
              avatarUrl={avatarUrl}
              packageKey={license.packageKey}
              licenseStatus={license.status}
              trialEndsLabel={
                license.status === "trial" && license.trialEndsAt
                  ? formatDate(license.trialEndsAt, "dayMonth")
                  : null
              }
            />
          </ShellBox>
        </ShellBox>
        {/* pb-24 on phones keeps the floating + button clear of the last row/link. */}
        <ShellBox className="dashboard-content p-4 pb-24 sm:p-6 sm:pb-6 animate-fade-in print:p-0 print:animate-none">
          {license.isRestricted && !pathAllowed ? (
            <RestrictedNotice license={license} />
          ) : navBlocked ? (
            <NavBlockedNotice />
          ) : (
            <>
              {/* A firm that has never paid gets ONE message: on Billing itself the
                  page says it ("Finish your payment…"), so the banner stays away. */}
              {license.isRestricted && pathAllowed && !(license.neverPaid && /^\/dashboard\/billing(\/|$)/.test(pathname)) && (
                <RestrictedBanner license={license} />
              )}
              {!license.isRestricted && license.renewal?.phase === "grace" && (
                <RenewalDueBanner
                  daysLeft={license.renewal.daysLeft ?? 0}
                  graceEndsOn={license.renewal.graceEndsOn}
                  canRenew={can(session.roles, "settings.billing", session.permissions)}
                />
              )}
              {children}
            </>
          )}
        </ShellBox>
      </ShellBox>
      {/* Floating quick-create button — bottom-right. Lets users add a lead,
          client, task, meeting, proposal or service request from anywhere
          without hunting through the sidebar. */}
      {/* Reloads once when a page's content never arrives or a chunk fails after a deploy. */}
      <ContentWatchdog />
      {/* "Session ended — please sign in again", when a call finds the login gone. */}
      <SessionEndedGuard />
      {!license.isRestricted && <QuickCreateFab />}
      {/* Ctrl/⌘-K command palette — jump to any module, quick-create, or search
          records. Gets the same role/license-filtered nav as the sidebar. */}
      {!license.isRestricted && <CommandPalette navItems={paletteNavItems} />}
      {!license.isRestricted && <KeyboardShortcuts pages={paletteNavItems.map((i) => i.href)} adds={quickAddItems.map((i) => i.href)} />}
      {/* "How did the call go?" after any Call / WhatsApp launcher, and the
          global Log a call drawer (Ctrl/⌘-K, + Add, the floating button). */}
      {!license.isRestricted && <ActivityLauncher />}
      {!license.isRestricted && <WhatsAppChatHost />}
      {/* First-run coachmark tour — runs once, spotlighting nav, search, Ctrl+K,
          quick-create and notifications so a new user isn't overwhelmed. */}
      {!license.isRestricted && <ProductTour />}
    </ShellBox>
    </FirmFlagsProvider>
    </CanDeleteProvider>
    </SeesAmountsProvider>
    </ConfirmProvider>
    </ToastProvider>
  );
}

/**
 * A renewal not paid on its due date: 7 days' grace with full access (the
 * owner's rule A). The owner and anyone who manages billing get a persistent
 * banner with a Renew button; everyone else a softer notice.
 */
function RenewalDueBanner({ daysLeft, graceEndsOn, canRenew }: { daysLeft: number; graceEndsOn: string; canRenew: boolean }) {
  const left = daysLeft === 0 ? "today is the last day" : `${daysLeft} day${daysLeft === 1 ? "" : "s"} left`;
  if (!canRenew) {
    return (
      <div role="status" className="mb-4 rounded-xl border border-border bg-secondary/70 px-3.5 py-2.5 text-sm text-muted-foreground print:hidden">
        Your firm&apos;s subscription renewal is due — the owner has been asked to renew ({left}).
      </div>
    );
  }
  return (
    <div role="alert" className="mb-6 rounded-xl border border-warning/50 bg-warning/5 p-3.5 flex flex-wrap items-center gap-3 text-sm print:hidden">
      <div className="size-9 rounded-lg bg-warning/10 grid place-items-center flex-shrink-0">
        <AlertTriangle className="size-4" />
      </div>
      <div className="flex-1 min-w-0">
        <span className="font-semibold">Your subscription renewal is due — renew now.</span>{" "}
        <span className="text-muted-foreground">
          {left[0].toUpperCase() + left.slice(1)} of full access (until {formatDate(graceEndsOn)}). Renewing in this time costs nothing extra.
        </span>
      </div>
      <Link href="/dashboard/billing" className="btn-primary text-xs whitespace-nowrap">
        Renew
      </Link>
    </div>
  );
}

function RestrictedBanner({ license }: { license: any }) {
  if (license.neverPaid) {
    // A firm whose first purchase is not paid yet: nothing to "renew".
    return (
      <div role="status" className="mb-6 rounded-xl border border-warning/50 bg-warning/5 p-3.5 flex flex-wrap items-center gap-3 text-sm">
        <div className="size-9 rounded-lg bg-warning/10 grid place-items-center flex-shrink-0">
          <AlertTriangle className="size-4" />
        </div>
        <div className="flex-1 min-w-0">
          <span className="font-semibold">Finish your payment to open your CRM.</span>{" "}
          <span className="text-muted-foreground">Your package is saved in Billing. Until it is paid, only Billing and Support are open.</span>
        </div>
        <Link href="/dashboard/billing" className={buttonClass("primary", "sm")}>
          Pay now
        </Link>
      </div>
    );
  }
  return (
    <div className="mb-6 rounded-xl border border-amber-200 bg-gradient-to-r from-amber-50 to-amber-50/60 p-3.5 flex items-center gap-3 text-sm shadow-sm">
      <div className="size-9 rounded-lg bg-amber-100 grid place-items-center flex-shrink-0">
        <AlertTriangle className="size-4 text-amber-700" />
      </div>
      <div className="flex-1">
        <span className="font-semibold text-amber-900">
          Your license is {license.status}.
        </span>{" "}
        <span className="text-amber-800/80">
          You can still access billing and support to renew. Other modules are paused.
        </span>
      </div>
      <Link href="/dashboard/billing" className="btn-accent text-xs whitespace-nowrap">
        Renew now
      </Link>
    </div>
  );
}

function RestrictedNotice({ license }: { license: any }) {
  if (license.neverPaid) {
    return (
      <div className="max-w-2xl mx-auto mt-12 card-elevated p-10 text-center brand-soft">
        <div className="size-16 mx-auto rounded-2xl bg-warning/10 grid place-items-center shadow-md">
          <AlertTriangle className="size-8" />
        </div>
        <h1 className="text-2xl font-bold mt-5 tracking-tight">Finish your payment to open your CRM</h1>
        <p className="text-muted-foreground mt-2 max-w-md mx-auto">
          Your account is ready and your package is saved in Billing. Once it is paid, the setup takes a few minutes and your CRM opens.
        </p>
        <div className="mt-6 flex flex-wrap gap-2 justify-center">
          <Link href="/dashboard/billing" className={buttonClass("primary")}>
            Pay now
          </Link>
          <Link href="/dashboard/support" className={buttonClass("secondary")}>
            Contact support
          </Link>
        </div>
      </div>
    );
  }
  return (
    <div className="max-w-2xl mx-auto mt-12 card-elevated p-10 text-center brand-soft">
      <div className="size-16 mx-auto rounded-2xl bg-amber-100 grid place-items-center shadow-md">
        <AlertTriangle className="size-8 text-amber-600" />
      </div>
      <h1 className="text-2xl font-bold mt-5 tracking-tight">
        Your license is {license.status}
      </h1>
      <p className="text-muted-foreground mt-2 max-w-md mx-auto">
        {license.reason ?? "Your subscription needs attention before you can continue using the app."}
      </p>
      <div className="mt-6 space-y-2 text-sm text-left bg-secondary/60 rounded-xl p-4 border border-border/60">
        <Row label="Plan" value={license.aumPriced ? `AUM-based · ${license.maxUsers} user${license.maxUsers === 1 ? "" : "s"}` : license.packageKey ?? "—"} />
        <Row label="Status" value={license.status} />
        <Row label="License end" value={license.licenseEndAt?.toLocaleDateString("en-IN") ?? "—"} />
      </div>
      <div className="mt-6 flex gap-2 justify-center">
        <Link href="/dashboard/billing" className="btn-primary">
          Renew subscription
        </Link>
        <Link href="/dashboard/support" className="btn-secondary">
          Contact support
        </Link>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}
