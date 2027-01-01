/**
 * Role-Based Access Control — the source of truth for "who can do what".
 *
 * The spec defines 7 roles (one platform + six tenant):
 *
 *   PLATFORM (lives under tenant_id = PLATFORM_TENANT_ID)
 *     1. platform_admin  — AINA super admin. Cross-tenant. Uses withPlatformAdmin().
 *
 *   TENANT-SCOPED (every MFD organisation)
 *     2. owner            — full access inside their MFD
 *     3. rm               — assigned leads / clients only
 *     4. back_office (ops)— operations: onboarding, transactions, KYC
 *     5. marketing        — campaigns + content; no investment data
 *     6. compliance       — DDQ + approvals + consents + SOPs
 *     7. team_member      — limited: assigned tasks only
 *
 * `branch_head` is a legacy/extra MFD role used to gate aggregated team views.
 * `investor` is reserved for the future client app and has no dashboard caps.
 *
 * Two layers of enforcement:
 *   - UI:  `can(roles, cap)` to hide / disable controls.
 *   - API: `require(roles, cap)` to throw 403 before mutating.
 *
 * Platform capabilities (creating tenants, suspending licenses, package
 * templates) live in the PLATFORM_CAPS list and are checked separately —
 * NOT through this `can()` matrix, because tenants must never grant them.
 */

export type Role =
  | "owner"
  | "rm"
  | "back_office"
  | "ops" // alias for back_office
  | "marketing"
  | "compliance"
  | "branch_head"
  | "team_member"
  // Specialist desks. A firm big enough to have a dedicated insurance or
  // servicing team should not have to hand those staff a Back Office role that
  // also lets them edit every client record.
  | "insurance_team"
  | "service_team"
  // Read-only. Auditors, a silent partner, a prospective buyer doing
  // diligence — people who must see the book and change nothing.
  | "viewer"
  | "investor";

export const ROLE_LABELS: Record<string, string> = {
  platform_admin: "Super Admin (AINA)",
  platform_support: "Admin (AINA)",
  owner: "MFD Owner / Admin",
  rm: "Relationship Manager",
  back_office: "Back Office Executive",
  ops: "Back Office Executive",
  marketing: "Marketing Executive",
  compliance: "Compliance / DDQ Executive",
  branch_head: "Branch Head",
  team_member: "Limited Team Member",
  insurance_team: "Insurance Team",
  service_team: "Service Team",
  viewer: "Viewer (read-only)",
  investor: "Investor (Client App)",
};

/**
 * Every capability the UI / API enforces.
 *
 * Naming convention: `<entity>.<action>[.scope]`
 *   - .all       = every row in the tenant
 *   - .assigned  = only rows where the user is the owner/RM/assignee
 *
 * Keep this list flat. New caps → add the key, then the role row in MATRIX.
 */
export type Capability =
  // Deleting records, in every module. Needed ON TOP OF the module's own
  // permission (lib/auth/record-delete.ts says where it is enforced).
  | "records.delete"
  // Investor data
  | "investor.view.all"
  | "investor.view.assigned"
  /** On top of the assigned clients: every client with a policy, a claim or an
   *  insurance opportunity, or looked after by the insurance team. */
  | "investor.view.insurance"
  | "investor.edit.all"
  | "investor.edit.assigned"
  | "investor.bulk_export"
  /** The Export button on module lists (leads, tasks, SIPs, policies…). Client
   *  lists keep `investor.bulk_export`. Owner + compliance; grantable. */
  | "data.export"
  /** The Sheet view on Leads and Clients: many records edited in one screen, as
   *  in Excel. Only on records the person may edit anyway. */
  | "data.sheet"
  | "investor.delete"
  | "investor.merge"
  | "investor.note.add"
  // A client's money: AUM, SIPs, folios, holdings, statements. Split from seeing
  // the client (2026-12-30) so an insurance team member can work on a client
  // without reading their investments.
  | "investor.amounts.view"
  // Households (family mapping). Separate from investor.* so an owner can let
  // a team member group clients into households without granting client edits.
  | "family.view"
  | "family.create"
  | "family.edit"
  // LEGACY: superseded by family.create + family.edit. Still honoured because
  // a non-empty permission list is an ALLOW-LIST — dropping it would silently
  // revoke households from every user who already has it granted. Hidden from
  // the picker (see capability-catalog.ts) so nobody grants it fresh.
  | "family.manage"
  | "family.delete"
  // Family mapping — grouping clients into households, split into the four
  // things a person can do there. Each is ADDITIVE to the household caps above
  // (access.ts accepts either), so nobody who could map before loses it.
  | "family.map.view"
  | "family.map.view_assigned"
  | "family.map.edit_assigned"
  | "family.map.create"
  | "family.map.edit"
  | "family.map.delete"
  // Leads
  | "lead.view.all"
  | "lead.view.assigned"
  /** On top of the assigned leads: every insurance lead. */
  | "lead.view.insurance"
  | "lead.edit.all"
  | "lead.edit.assigned"
  // Transactions / SIPs / Mandates
  | "transactions.view"
  | "transactions.execute"
  // Onboarding + KYC (back-office)
  | "onboarding.manage"
  | "kyc.manage"
  // Service requests + Complaints
  | "service_request.view.all"
  | "service_request.view.assigned"
  | "service_request.manage"
  | "service_request.delete"
  | "complaint.manage"
  // Review meetings
  | "review_meeting.manage.all"
  | "review_meeting.manage.assigned"
  // Tasks
  | "task.view.all"
  | "task.view.assigned"
  | "task.report.download"
  | "attendance.report.download"
  | "task.edit.all"
  | "task.edit.assigned"
  // Documents
  | "document.view"
  | "document.upload"
  | "document.delete"
  // Workflows
  | "workflow.view"
  | "workflow.edit"
  | "workflow.publish"
  // Templates + broadcasts + campaigns
  | "template.view"
  | "template.edit"
  | "template.approve"
  | "campaign.send"
  | "communication.send"
  // Segments (audience lists for campaigns + workflow triggers)
  | "segments.view"
  | "segments.manage"
  // Proposals (Mutual Fund / Insurance / PMS / AIF)
  | "proposal.view"
  | "proposal.write"
  | "financial_plan.view"
  | "financial_plan.manage"
  | "proposal.send"
  // Insurance policy register
  | "insurance.view"
  | "insurance.write"
  // The firm's whole insurance book on the Insurance Business Command Centre
  // and the policy register — for an Insurance Head who does not otherwise see
  // every client.
  | "insurance.view.all"
  // Split from insurance.view / insurance.write (2026-12-30): a firm whose
  // policy, claims and quotation teams are different people ticks each apart.
  | "insurance.claims.view"
  | "insurance.claims.write"
  // The files on a claim: discharge summary, bills, reports — health records.
  | "insurance.papers.view"
  | "insurance.commission.view"
  | "insurance.quotes.view"
  | "insurance.quotes.write"
  // Orders, XSIPs and mandates on NSE MF Invest (lib/nse/), on clients the
  // user may edit — and only once the firm has switched NSE orders on.
  | "nse.transact"
  // Compliance + DDQ + risk profile + consent + SOP
  | "compliance.view"
  | "induction.view"
  | "induction.manage"
  | "training.manage"
  | "chat.use"
  | "compliance.edit"
  | "compliance.approve"
  | "risk_profile.manage"
  | "goal.manage"
  | "consent.manage"
  | "sop.manage"
  // Reports
  | "reports.business"
  | "reports.team"
  | "reports.commission"
  /** The insurance reports (Insurance → Reports), without the firm's other reports. */
  | "reports.insurance"
  | "reports.manage"
  /** The Equity desk alone: daily brokerage and DMAT accounts. Business reports opens it too. */
  | "equity.desk"
  // Practice finances — the firm's OWN books (P&L, net profit, margin, the
  // expense ledger incl. team salaries). Owner-confidential; distinct from
  // reports.commission (which is broader, for commission MIS / reconciliation).
  | "finances.view"
  // Dashboards
  | "dashboard.view.owner"
  | "dashboard.view.compliance"
  | "dashboard.view.marketing"
  | "dashboard.view.ops"
  | "dashboard.view.rm"
  | "dashboard.view.branch"
  | "dashboard.view.all_branches"
  | "dashboard.view.insurance"
  | "dashboard.view.claims"
  | "dashboards.manage"
  // Master settings + admin
  | "settings.users"
  | "settings.billing"
  | "settings.masters"
  // Adding schemes to the firm's Scheme Master: "New scheme" and "Sync from AMFI".
  // Changing or shortlisting a scheme stays with compliance.edit.
  | "scheme.add"
  | "settings.dashboard"
  | "settings.security"
  | "settings.desks"
  // Payroll — salaries are owner-only unless granted (docs/PAYROLL_MODULE_DESIGN.md)
  | "payroll.manage"
  | "payroll.view";


/**
 * Capability matrix per role. Roles in the array are allowed.
 * `owner` is granted everything via the special case in `can()`.
 */
const MATRIX: Record<Capability, Role[]> = {
  // Every working role, so nobody lost a delete they had when this arrived; the
  // owner takes it away per person under Customize Access Permissions.
  "records.delete": ["rm", "back_office", "ops", "marketing", "compliance", "branch_head", "team_member", "insurance_team", "service_team"],

  // Investor data — back_office sees all, RM sees assigned, marketing blocked.
  "investor.view.all": ["compliance", "back_office", "ops", "service_team"],
  "investor.view.assigned": ["rm", "branch_head", "insurance_team"],
  // No role: an insurance desk's logins get it (lib/auth/insurance-desk.ts), or a tick.
  "investor.view.insurance": [],
  "investor.edit.all": ["back_office", "ops"],
  "investor.edit.assigned": ["rm"],
  "investor.bulk_export": ["compliance"],
  "data.export": ["compliance"],
  // Owner (implicit) and branch heads; anyone else by a tick.
  "data.sheet": ["branch_head"],
  // Permanent hard-delete of a client + its owned data subgraph (cascades).
  // Deliberately NARROWER than investor.edit.all: editing a phone number must
  // not imply the power to irreversibly erase a client's whole history. Owner
  // wins via can(); compliance owns DPDP erasure. RM / back_office / ops do NOT
  // get it — they soft-close instead.
  "investor.delete": ["compliance"],
  // Merge and unmerge clients (2026-12-21). Owner / Admin always; the Branch Head had it by role before it
  // was a permission, so keeps it by default. Others only when ticked (lib/investors/merge-access.ts).
  "investor.merge": ["branch_head"],
  "investor.note.add": ["rm", "back_office", "ops", "branch_head", "compliance", "insurance_team", "service_team"],
  // Every role that can open a client had this before the split; a firm unticks it per person.
  "investor.amounts.view": ["rm", "back_office", "ops", "marketing", "branch_head", "compliance", "team_member", "insurance_team", "service_team"],
  // Households: an RM groups their OWN book into families, so they manage.
  // Deleting unlinks every client in the household, so it stays narrower.
  "family.view": ["rm", "back_office", "ops", "branch_head", "compliance", "insurance_team", "service_team"],
  "family.create": ["rm", "back_office", "ops", "branch_head"],
  "family.edit": ["rm", "back_office", "ops", "branch_head"],
  "family.manage": ["rm", "back_office", "ops", "branch_head"],
  "family.delete": ["back_office", "ops"],
  // Family mapping: same people as before, so default behaviour is unchanged.
  "family.map.view": ["rm", "back_office", "ops", "branch_head", "compliance", "insurance_team", "service_team"],
  // "…assigned" limits the group's view / edit to families the person is the RM of. Opt-in per user
  // (tick it instead of the all-families permission), so no role has it by default.
  "family.map.view_assigned": [],
  "family.map.edit_assigned": [],
  "family.map.create": ["rm", "back_office", "ops", "branch_head"],
  "family.map.edit": ["rm", "back_office", "ops", "branch_head"],
  "family.map.delete": ["rm", "back_office", "ops", "branch_head"],

  // Leads — marketing + owner own pipeline; RM works assigned.
  "lead.view.all": ["marketing", "branch_head", "compliance", "back_office", "ops"],
  "lead.view.assigned": ["rm"],
  "lead.view.insurance": [],
  "lead.edit.all": ["marketing", "branch_head", "back_office", "ops"],
  "lead.edit.assigned": ["rm"],

  // Transactions — execute by back_office + RM; everyone in ops/compliance views.
  "transactions.view": ["back_office", "ops", "rm", "branch_head", "compliance", "service_team"],
  "transactions.execute": ["back_office", "ops", "rm"],

  // Back-office specialties
  "onboarding.manage": ["back_office", "ops"],
  "kyc.manage": ["back_office", "ops", "compliance", "service_team"],

  // Service requests / complaints
  "service_request.view.all": ["back_office", "ops", "compliance", "service_team"],
  "service_request.view.assigned": ["rm", "insurance_team"],
  "service_request.manage": ["back_office", "ops", "service_team"],
  // Permanent deletion: the owner (implicit) and anyone it is granted to.
  "service_request.delete": [],
  "complaint.manage": ["compliance", "back_office", "ops", "service_team"],

  // Review meetings — back_office plans for all, RM runs assigned
  "review_meeting.manage.all": ["back_office", "ops", "branch_head"],
  "review_meeting.manage.assigned": ["rm"],

  // Tasks — every working role plus limited team_member
  "task.view.all": ["compliance", "back_office", "ops", "marketing", "branch_head", "service_team"],
  "task.view.assigned": ["rm", "team_member", "branch_head", "insurance_team"],
  // Daily task report (one firm, lib/tasks/daily-report): no role has it — Owner / Admin only,
  // and an owner's own permission list can take it away (mayDownloadDailyReport).
  "task.report.download": [],
  // Daily attendance report (one firm, lib/attendance/daily-report): the same rule.
  "attendance.report.download": [],
  "task.edit.all": ["back_office", "ops", "marketing"],
  "task.edit.assigned": ["rm", "team_member", "compliance", "branch_head", "insurance_team", "service_team"],

  // Documents
  "document.view": ["compliance", "back_office", "ops", "rm", "branch_head", "marketing", "insurance_team", "service_team"],
  // Induction (team training). Everyone can see their OWN track; managing
  // tracks/questions sits with compliance + branch heads (owner bypasses).
  "induction.view": ["rm", "branch_head", "back_office", "ops", "marketing", "compliance", "team_member"],
  "induction.manage": ["compliance", "branch_head"],
  // Team Trainings (lib/trainings/access.ts): keep the record. Without it a person sees their own trainings.
  "training.manage": ["compliance", "branch_head"],
  // Team Chat (lib/chat): everyone who works here, and only in the chats they are in. Never a client.
  "chat.use": ["rm", "back_office", "ops", "marketing", "compliance", "branch_head", "team_member", "insurance_team", "service_team", "viewer"],
  "document.upload": ["back_office", "ops", "rm", "compliance", "team_member", "branch_head", "insurance_team", "service_team"],
  "document.delete": ["compliance"],

  // Workflows — ops/compliance draft, owner + compliance publish (publishing
  // changes live automation, so it stays close to the compliance gate).
  "workflow.view": ["compliance", "marketing", "back_office", "ops"],
  "workflow.edit": ["back_office", "ops", "compliance"],
  "workflow.publish": ["compliance"],

  // Templates + campaigns + content calendar
  "template.view": ["marketing", "compliance"],
  "template.edit": ["marketing"],
  "template.approve": ["compliance"],
  "campaign.send": ["marketing"],
  // Ad-hoc 1:1 client email (Compose) — the front-line + ops who actually
  // correspond with clients; marketing already has campaign.send for bulk.
  "communication.send": ["rm", "branch_head", "back_office", "ops", "marketing", "insurance_team", "service_team"],

  // Segments (audience lists). Marketing builds them for campaigns;
  // back-office reads to seed workflow triggers.
  "segments.view": ["marketing", "back_office", "ops", "compliance", "branch_head"],
  "segments.manage": ["marketing", "back_office", "ops"],

  // Proposals — RM/back_office prepare, compliance reviews, owner sends.
  "proposal.view": ["rm", "branch_head", "back_office", "ops", "compliance", "marketing", "insurance_team"],
  "proposal.write": ["rm", "branch_head", "back_office", "ops"],
  // Financial plans are a distinct advisory deliverable — same role set as
  // proposals so no one loses access, but a dedicated capability.
  "financial_plan.view": ["rm", "branch_head", "back_office", "ops", "compliance", "marketing"],
  "financial_plan.manage": ["rm", "branch_head", "back_office", "ops"],
  "proposal.send": ["rm", "branch_head"],

  // Insurance — RM + back-office maintain; compliance reads.
  "insurance.view": ["rm", "branch_head", "back_office", "ops", "compliance", "insurance_team"],
  "insurance.write": ["rm", "branch_head", "back_office", "ops", "insurance_team"],
  // Firm-wide insurance book. Deliberately no role: the Insurance Head gets it
  // by an explicit tick (owner through the hard-case in can()). Without it the
  // command centre shows the viewer's own book.
  "insurance.view.all": [],
  // Same roles as insurance.view / insurance.write held before the split, so no
  // one gained or lost anything; the difference is what an owner can untick.
  "insurance.claims.view": ["rm", "branch_head", "back_office", "ops", "compliance", "insurance_team"],
  "insurance.claims.write": ["rm", "branch_head", "back_office", "ops", "insurance_team"],
  "insurance.papers.view": ["rm", "branch_head", "back_office", "ops", "compliance", "insurance_team"],
  "insurance.commission.view": ["rm", "branch_head", "back_office", "ops", "compliance", "insurance_team"],
  "insurance.quotes.view": ["rm", "branch_head", "back_office", "ops", "compliance", "insurance_team"],
  "insurance.quotes.write": ["rm", "branch_head", "back_office", "ops", "insurance_team"],

  // NSE MF Invest orders — the people who already place business for a client.
  "nse.transact": ["rm", "branch_head", "back_office", "ops"],

  // Compliance + adjacent
  "compliance.view": ["compliance"],
  "compliance.edit": ["compliance"],
  "compliance.approve": ["compliance"],
  "risk_profile.manage": ["compliance", "back_office", "ops", "rm"],
  // Goal planning is an RM/back-office advisory task (distinct from risk
  // profiling). branch_head supervises; compliance kept for back-compat with
  // the prior risk_profile.manage gate so no one loses existing access.
  "goal.manage": ["rm", "branch_head", "back_office", "ops", "compliance"],
  "consent.manage": ["compliance", "back_office", "ops"],
  "sop.manage": ["compliance"],

  // Reports
  "reports.business": ["compliance", "branch_head"],
  "reports.team": ["branch_head"],
  // Commission/brokerage MIS — the back-office team that runs reconciliation,
  // branch heads (team payout view) and compliance. Owner sees all via the
  // hard-case in can(). RMs are intentionally excluded (firm-level economics).
  "reports.commission": ["back_office", "ops", "branch_head", "compliance"],
  "reports.insurance": ["branch_head", "compliance"],
  "equity.desk": [],
  // Practice finances (firm P&L + salaries) — owner-grade. Back-office keeps
  // access as the bookkeeper who maintains the expense ledger; ops / branch_head
  // / compliance are deliberately excluded (the firm's profit + team salaries are
  // owner-confidential). Owner wins via the hard-case in can().
  "finances.view": ["back_office"],
  // Custom report builder — can compose reports over any catalog field
  // (incl. PII columns), so it's limited to management/back-office roles.
  // Owner wins via can(). RM/ops excluded until per-field gating lands.
  "reports.manage": ["branch_head", "compliance", "back_office"],

  // Dashboards
  "dashboard.view.owner": ["compliance", "branch_head"],
  "dashboard.view.compliance": ["compliance"],
  "dashboard.view.marketing": ["marketing"],
  "dashboard.view.ops": ["back_office", "ops", "service_team"],
  "dashboard.view.rm": ["rm", "insurance_team"],
  // The branch command centre (?scope=branch), locked to the viewer's own
  // branch. Branch heads open it by default.
  "dashboard.view.branch": ["branch_head"],
  // Lifts that lock: pick ANY branch on the branch command centre, and see the
  // firm-wide cockpit. Deliberately granted to no role — owner has it through
  // the hard-case in can(), and anyone else gets it only by an explicit tick in
  // "Customize access permissions". That is the brief's "do not allow access
  // to another branch unless explicitly permitted by CRM security".
  //
  // It does NOT replace dashboard.view.owner, which ~38 other screens (RTA
  // import, client merge, team scorecard, command centre…) use to mean
  // "firm-wide", and which branch_head still holds. Narrowing those is a
  // separate decision; this key only governs the dashboard page.
  "dashboard.view.all_branches": [],
  // The Insurance Business Command Centre (?scope=insurance) — the insurance
  // team's home. Firm-wide figures additionally need insurance.view.all.
  "dashboard.view.insurance": ["insurance_team"],
  // The Insurance Claims Control Centre (?scope=claims) — the claims team's
  // queue. Claims are firm-wide there, as they already are on the claims register.
  "dashboard.view.claims": ["insurance_team"],
  // Manage dashboards (Zoho's "Manage Dashboards"): edit, share, lock, assign
  // and delete ANY dashboard, set the firm's default per role and per user, and
  // see other users' dashboards. Owner has it through the hard-case in can();
  // granted to no role by default. Without it a branch head still shares
  // within their branch and everyone creates private dashboards and clones.
  "dashboards.manage": [],

  // Org admin. User management + billing stay owner-only by design (account
  // ownership boundary) — owner is granted them via the hard-case in can().
  // Master lookup lists are operational data the back-office/compliance team
  // legitimately maintains, so they're delegable.
  "settings.users": [],
  // Payroll: nobody but the owner sees salaries until the owner grants it.
  "payroll.manage": [],
  "payroll.view": [],
  "settings.billing": [],
  "settings.masters": ["compliance", "back_office", "ops"],
  // The same people who could add a scheme when it went with compliance.edit (migration 0438).
  "scheme.add": ["compliance"],
  "settings.security": ["compliance"],
  // Dashboard judgement thresholds (target bands, stale-lead days, proposal
  // ageing…). Firm-wide policy, so owner-only unless explicitly granted.
  "settings.dashboard": [],
  // Desks are sub-branch team structure (RM → desk → branch rollup). Branch
  // heads own their branch's desks; ops/back-office admins maintain the org
  // chart. Owner is granted via the hard-case in can().
  "settings.desks": ["branch_head", "back_office", "ops"],
};

/**
 * Roles a tenant admin is allowed to GRANT to a team member (invite / edit).
 *
 * CRITICAL: this excludes the platform roles (`platform_admin`,
 * `platform_support`) and `investor`. A tenant must never be able to mint a
 * platform_admin — that role bypasses tenant RLS via withPlatformAdmin() and
 * would be a cross-tenant superuser escalation. Always validate inbound role
 * arrays against this set before persisting them.
 */
export const ASSIGNABLE_ROLES: Role[] = [
  "owner",
  "rm",
  "back_office",
  "ops",
  "marketing",
  "compliance",
  "branch_head",
  "team_member",
  "insurance_team",
  "service_team",
  "viewer",
];

const ASSIGNABLE_ROLE_SET = new Set<string>(ASSIGNABLE_ROLES);

/** True iff every role in the list is a tenant-assignable role. */
export function areAssignableRoles(roles: string[] | undefined | null): boolean {
  return Array.isArray(roles) && roles.length > 0 && roles.every((r) => ASSIGNABLE_ROLE_SET.has(r));
}

/**
 * `viewer` is read-only BY CONSTRUCTION.
 *
 * Derived from the matrix instead of hand-listed on ~25 rows, for two reasons:
 * a new read capability added later is covered automatically, and — more
 * importantly — nobody can hand a Viewer a write by adding them to the wrong
 * row. A capability qualifies only if a `view` segment is its action, so
 * `investor.view.all` and `dashboard.view.owner` are in while
 * `investor.bulk_export`, `*.manage`, `*.edit`, `*.write`, `*.send`,
 * `*.approve`, `*.delete` and `*.execute` can never be.
 *
 * Bulk export is excluded on purpose: reading a client on screen is a
 * different act from walking out with the whole book as a spreadsheet.
 */
const VIEWER_DENY: Capability[] = [
  // The firm's OWN books — P&L, margin, the expense ledger including team
  // salaries. Owner-confidential by the definition above it; a read-only role
  // handed out to an auditor or a partner must not pick it up by default.
  // Grant it deliberately via custom permissions if a particular viewer needs it.
  "finances.view",
  // The insurance desk's own additions; a viewer already sees every client and lead.
  "investor.view.insurance",
  "lead.view.insurance",
];

function isPureReadCapability(cap: string): boolean {
  if (VIEWER_DENY.includes(cap as Capability)) return false;
  // Split on "." so the ACTION must literally be `view` — substring matching
  // would catch `review_meeting.manage.all`, which is a write.
  const parts = cap.split(".");
  if (!parts.includes("view")) return false;
  return !/export|bulk/.test(cap);
}
for (const cap of Object.keys(MATRIX) as Capability[]) {
  if (isPureReadCapability(cap) && !MATRIX[cap].includes("viewer")) MATRIX[cap].push("viewer");
}

/** Runtime list of every tenant capability (the keys of MATRIX). */
export const ALL_CAPABILITIES = Object.keys(MATRIX) as Capability[];
const CAPABILITY_SET = new Set<string>(ALL_CAPABILITIES);

/** True iff every entry is a known capability (used to validate custom grants). */
export function areKnownCapabilities(caps: string[] | undefined | null): boolean {
  return Array.isArray(caps) && caps.every((c) => CAPABILITY_SET.has(c));
}

/**
 * Platform-level (AINA) capabilities. Held only by `platform_admin`.
 * These actions hit /super-admin/* routes; they bypass tenant RLS via
 * `withPlatformAdmin()` in src/db/client.ts.
 */
export type PlatformCapability =
  | "platform.tenant.create"
  | "platform.tenant.suspend"
  | "platform.tenant.activate"
  | "platform.tenant.edit"
  | "platform.tenant.delete"
  | "platform.tenant.view_all"
  | "platform.tenant.usage"
  | "platform.package.manage"
  | "platform.license.assign"
  | "platform.billing.manage"
  | "platform.support.view"
  | "platform.master.manage"
  | "platform.staff.manage"
  | "platform.settings.manage"
  /** Aina's own Plan Fit meetings with MFD firms (/super-admin/plan-fit). */
  | "platform.sales.meetings";

export const PLATFORM_CAPS: PlatformCapability[] = [
  "platform.tenant.create",
  "platform.tenant.suspend",
  "platform.tenant.activate",
  "platform.tenant.edit",
  "platform.tenant.delete",
  "platform.tenant.view_all",
  "platform.tenant.usage",
  "platform.package.manage",
  "platform.license.assign",
  "platform.billing.manage",
  "platform.support.view",
  "platform.master.manage",
  "platform.staff.manage",
  "platform.settings.manage",
  "platform.sales.meetings",
];

/**
 * Not a role anyone holds: getSession appends it to session.roles (never to the
 * token) when the firm's "clientBookEverywhere" switch is on, so every screen's
 * "View all clients" check passes for its RMs and branch heads. See
 * lib/auth/shared-book.ts.
 */
export const SHARED_BOOK_MARKER = "~shared_client_book";

/**
 * The viewer's real roles, without the shared-book marker. For checks that let
 * someone CHANGE other people's work (edit / delete another RM's entry, bulk
 * actions across the firm): the shared book widens what is seen, never that.
 */
export function rolesWithoutSharedBook(roles: string[] | undefined): string[] {
  return (roles ?? []).filter((r) => r !== SHARED_BOOK_MARKER);
}

/** Returns true if the caller has the capability via any of their roles OR a custom permission grant. */
export function can(userRoles: string[] | undefined, cap: Capability, userPermissions?: string[] | null): boolean {
  if (!userRoles?.length) return false;
  if (userRoles.includes("owner")) return true; // owner always wins

  // A NON-EMPTY custom permission list is an ALLOW-LIST: it defines exactly
  // what this user may do. That is what “Customize access permissions” in the
  // employee form promises — ticking grants, UNTICKING TAKES AWAY. Treating it
  // as merely additive (the previous behaviour) made every untick a no-op,
  // because the role still granted the capability underneath.
  //
  // Empty or absent means “inherit the role defaults”, and that distinction is
  // load-bearing: sessions issued before this change carry permissions: [] for
  // every non-customised user, so treating [] as an allow-list would have
  // locked out everyone holding an existing token. The form fills the list from
  // the role’s defaults the moment Customize is ticked, so a real list is
  // always complete rather than a single stray grant.
  if (userPermissions && userPermissions.length > 0) {
    return userPermissions.includes(cap);
  }

  // One shared client book on every screen (per-firm flag
  // "clientBookEverywhere"): getSession adds this marker for a role-default
  // user who can see clients, and it reads as "View all clients".
  if (cap === "investor.view.all" && userRoles.includes(SHARED_BOOK_MARKER)) return true;

  // Role-matrix grant.
  const allowed = MATRIX[cap] ?? [];
  if (userRoles.some((r) => allowed.includes(r as Role))) return true;

  return false;
}

/** The roles that hold a capability by default (the owner holds every one). For queries about OTHER people; use `can` for the caller. */
export function rolesHolding(cap: Capability): string[] {
  return ["owner", ...(MATRIX[cap] ?? [])];
}

/** Throws a 403-shaped error if the caller is not authorised. */
export function require(userRoles: string[] | undefined, cap: Capability, userPermissions?: string[] | null): void {
  if (!can(userRoles, cap, userPermissions)) {
    throw Object.assign(new Error(`forbidden: missing ${cap}`), { status: 403 });
  }
}

/**
 * Pass-if-any helper — handler that legitimately accepts multiple
 * capabilities (e.g. lead create allowed for owners, marketing, RMs,
 * AND branch heads). Avoids ugly inline OR chains.
 *
 *   requireAny(session.roles, ["lead.edit.all", "lead.edit.assigned"], session.permissions);
 */
export function requireAny(userRoles: string[] | undefined, caps: Capability[], userPermissions?: string[] | null): void {
  if (caps.some((c) => can(userRoles, c, userPermissions))) return;
  throw Object.assign(new Error(`forbidden: missing one of ${caps.join(", ")}`), { status: 403 });
}

/**
 * Platform-capability check — separate from the tenant `can()` matrix because
 * tenant role mixtures must never grant these.
 */
export function canPlatform(userRoles: string[] | undefined, cap: PlatformCapability): boolean {
  if (!userRoles?.length) return false;
  // "Super Admin" (platform_admin) and "Admin" (platform_support) are BOTH full
  // platform administrators — each can perform every platform action, including
  // creating other Admins and Super Admins. (Historically platform_support was
  // read-only; it was promoted to a full "Admin" tier.)
  if (!userRoles.includes("platform_admin") && !userRoles.includes("platform_support")) return false;
  return PLATFORM_CAPS.includes(cap);
}

export function requirePlatform(userRoles: string[] | undefined, cap: PlatformCapability): void {
  if (!canPlatform(userRoles, cap)) {
    throw Object.assign(new Error(`forbidden: missing platform capability ${cap}`), { status: 403 });
  }
}

/** Returns the most senior role label for UI display. */
export function primaryRoleLabel(roles: string[]): string {
  if (roles.includes("platform_admin")) return ROLE_LABELS.platform_admin;
  if (roles.includes("platform_support")) return ROLE_LABELS.platform_support;
  for (const r of ["owner", "branch_head", "compliance", "marketing", "back_office", "ops", "rm", "insurance_team", "service_team", "team_member"]) {
    if (roles.includes(r)) return ROLE_LABELS[r] ?? r;
  }
  return roles[0] ?? "User";
}

/** Returns the default home page for a role. */
export function defaultHomeFor(roles: string[]): string {
  if (roles.includes("platform_admin") || roles.includes("platform_support")) return "/super-admin";
  if (roles.includes("owner")) return "/dashboard";
  if (roles.includes("compliance")) return "/dashboard/compliance";
  if (roles.includes("marketing")) return "/dashboard/campaigns";
  // back_office / ops used to land on /dashboard/onboarding before the
  // module was retired (its 11-stage pipeline merged into the unified
  // blueprint engine that lives in Leads + Clients). Send them to Tasks
  // — that's the work-queue view they actually use day to day.
  if (roles.includes("back_office") || roles.includes("ops")) return "/dashboard/tasks";
  if (roles.includes("rm") || roles.includes("branch_head")) return "/dashboard";
  if (roles.includes("team_member")) return "/dashboard/tasks";
  return "/dashboard/tasks";
}
