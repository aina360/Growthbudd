/**
 * Sheet view, server side: who gets it, and a page of leads or clients as the
 * rows and columns the grid draws — with a lock, and its reason, on whatever
 * this viewer's save would refuse. The pages pass the rows they already loaded
 * under the viewer's own scope; nothing here widens it.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { associateOptions, platformOptions } from "@/lib/business/dropdowns";
import { loadBusinessDropdowns } from "@/lib/business/dropdowns-server";
import { ENTRY_ASSOCIATE_FLAG, ENTRY_STATUS_FLAG, ENTRY_BUSINESS_TYPE_FLAG, ENTRY_TXN_TYPE_FLAG, offeredStatuses } from "@/lib/business/entry-options";
import { RTA_STATUS_LABEL, entryRtaStatus } from "@/lib/business/rta-status";
import { BUSINESS_ENTRY_STATUSES } from "@/db/schema/business_entries";
import { lineTypeLabel } from "@/lib/investors/business-entry-types";
import { formatINR } from "@/lib/utils";
import { isFieldAllowed } from "@/lib/auth/field-gate";
import type { LicenseState } from "@/lib/auth/license";
import { can, rolesWithoutSharedBook } from "@/lib/auth/rbac";
import { categoryIsAuto } from "@/lib/investors/category-rules-server";
import { categoryLabels, categoryOptions } from "@/lib/investors/client-categories";
import { loadCategoryRows } from "@/lib/investors/client-categories-server";
import { isMinorKey, ownPan } from "@/lib/investors/pan-display";
import { canEditAllLeads, isBranchScoped } from "@/lib/leads/access";
import { collaboratorsOf, worksOnTask } from "@/lib/tasks/collaborators";
import { TASK_CLEAR_DESCRIPTION_FLAG } from "@/lib/tasks/form-layout";
import { OWN_STEP_FLAG, isStepOnly } from "@/lib/tasks/own-step";
import { statusBoxOf, workScopeOf } from "@/lib/tasks/status-choices";
import { TASK_WORK_STATUS_FLAG } from "@/lib/tasks/work-status";
import { taskChecklist } from "@/db/schema";
import type { StageTone } from "@/lib/leads/stages";
import { seesAmounts } from "@/lib/auth/money-access";
import { clientCells, leadCells } from "./cells";
import { clientSheetColumns, leadSheetColumns, type ClientColumnKey, type SheetPerson } from "./columns";
import { indiaDate, type SheetColumn, type SheetModule, type SheetRow } from "./core";
import { entryCells, entrySheetColumns, type EntryLike } from "./entries";
import { taskCells, taskSheetColumns, type TaskLike } from "./tasks";

/** Rows on one page of a sheet. */
export const SHEET_PAGE_SIZE = 100;

/** "Sheet view" in Roles & Permissions, and the right to change these records at all. */
export function canUseSheet(session: SessionUser, module: SheetModule): boolean {
  const has = (c: Parameters<typeof can>[1]) => can(session.roles, c, session.permissions);
  if (!has("data.sheet")) return false;
  // Who may open and change Business Entries at all (the routes' own rule).
  if (module === "entries") return ["owner", "branch_head", "rm", "back_office", "ops"].some((r) => session.roles.includes(r));
  if (module === "tasks") return has("task.edit.all") || has("task.edit.assigned");
  return module === "leads" ? has("lead.edit.all") || has("lead.edit.assigned") : has("investor.edit.all") || has("investor.edit.assigned");
}

export type SheetData = { columns: SheetColumn[]; rows: SheetRow[] };

async function loadPeople(tx: Tx, tenantId: string) {
  const all = (await tx.execute(sql`
    SELECT id, name, email, (status = 'active' AND deleted_at IS NULL) AS active
      FROM users WHERE tenant_id = ${tenantId}::uuid ORDER BY name ASC NULLS LAST, email ASC`)).rows as unknown as Array<SheetPerson & { active: boolean }>;
  const names = new Map(all.map((p) => [p.id, p.name?.trim() || p.email || "Unnamed"]));
  return { people: all.filter((p) => p.active), personName: (id: string) => names.get(id) ?? "Someone who left" };
}

type LeadRecord = Parameters<typeof leadCells>[0] & { id: string; branchId: string | null; convertedInvestorId: string | null };

export async function leadSheet(tx: Tx, session: SessionUser, leads: LeadRecord[], pipeline: {
  stages: readonly { key: string; label: string; tone: StageTone }[];
  stageName: (stage: string) => string;
  stageTone: (stage: string) => StageTone | undefined;
}): Promise<SheetData> {
  const editsAll = canEditAllLeads(session);
  const branchOnly = isBranchScoped(session);
  const rows = leads.map((l): SheetRow => {
    const why = l.convertedInvestorId ? "Already a client. Change it on the client"
      : branchOnly ? (l.branchId === session.branchId ? "" : "This lead is in another branch")
      : editsAll || l.ownerId === session.userId ? "" : "This lead is not yours to change";
    return { id: l.id, href: `/dashboard/leads/${l.id}`, cells: leadCells(l), ...(why ? { locks: { "*": why } } : {}) };
  });
  const columns = leadSheetColumns({ rows, ...pipeline, ...(await loadPeople(tx, session.tenantId)), canAssign: editsAll });
  return { columns, rows };
}

type ClientRecord = Parameters<typeof clientCells>[0] & { id: string; branchId: string | null; familyId: string | null };

const LICENCE: Record<ClientColumnKey, string[]> = {
  phone: ["phone"], email: ["email"], pan: ["pan"], city: ["city", "address"], rmId: ["rm_id", "rm"], status: ["status"],
  segmentTag: ["segment_tag", "segment"], clientCategory: ["client_category"], aum: ["aum"], activeSipAmount: ["active_sip_amount", "sip"],
  kycStatus: ["kyc_status", "kyc"], riskProfile: ["risk_profile", "risk"],
};

export async function clientSheet(tx: Tx, session: SessionUser, clients: ClientRecord[], license: LicenseState | null): Promise<SheetData> {
  const editsAll = can(session.roles, "investor.edit.all", session.permissions);
  const branchOnly = isBranchScoped(session);

  // What the family owns: its address (else the head's) and its review
  // frequency, by the rules of lib/families/shared-details.ts.
  const familyIds = [...new Set(clients.map((c) => c.familyId).filter((f): f is string => !!f))];
  const families = new Map<string, { head: string | null; address: boolean; review: boolean }>();
  if (familyIds.length) {
    const found = (await tx.execute(sql`
      SELECT f.id, f.primary_investor_id AS head, f.address AS own, h.address AS heads, f.review_frequency IS NOT NULL AS review
        FROM families f
        LEFT JOIN investors h ON h.id = f.primary_investor_id AND h.tenant_id = f.tenant_id
                             AND h.deleted_at IS NULL AND h.merged_into_id IS NULL
       WHERE f.tenant_id = ${session.tenantId}::uuid
         AND f.id IN (${sql.join(familyIds.map((id) => sql`${id}::uuid`), sql`, `)})`)).rows as Array<{ id: string; head: string | null; own: unknown; heads: unknown; review: boolean }>;
    const filled = (a: unknown) => !!a && typeof a === "object" && Object.values(a).some((v) => String(v ?? "").trim());
    for (const f of found) families.set(f.id, { head: f.head, address: filled(f.own) || filled(f.heads), review: f.review });
  }

  const rows = clients.map((c): SheetRow => {
    const locks: Record<string, string> = {};
    if (!editsAll && !(branchOnly ? c.branchId === session.branchId : c.rmId === session.userId)) {
      locks["*"] = branchOnly ? "This client is in another branch" : "This client is not yours to change";
    }
    const f = c.familyId ? families.get(c.familyId) : undefined;
    if (f?.address && f.head !== c.id) locks.city = "Comes from the family. Change it on the family head";
    if (f?.review) locks.reviewFrequency = "Comes from the family. Change it on the family, or on the client's own page";
    if (isMinorKey(c.pan) && !ownPan(c.pan)) locks.pan = "Filed under the guardian's PAN. Change it on the client";
    return { id: c.id, href: `/dashboard/investors/${c.id}`, cells: clientCells(c), ...(Object.keys(locks).length ? { locks } : {}) };
  });

  const categories = await loadCategoryRows(tx);
  const labels = categoryLabels(categories);
  const occupations = (await tx.execute(sql`
    SELECT label FROM master_values
     WHERE tenant_id = ${session.tenantId}::uuid AND is_active = true AND master_type = 'occupation'
     ORDER BY sort_order ASC, label ASC`)).rows as Array<{ label: string }>;
  const columns = clientSheetColumns({
    rows, ...(await loadPeople(tx, session.tenantId)), canAssign: editsAll,
    categories: categoryOptions(categories), categoryName: (code) => labels[code] ?? code, categoryAuto: await categoryIsAuto(tx, session.tenantId),
    occupations: occupations.map((o) => o.label),
    allowed: (key) => (seesAmounts(session) || (key !== "aum" && key !== "activeSipAmount")) && LICENCE[key].some((f) => isFieldAllowed(license, "investor", f)),
  });
  // A field this firm's licence hides never leaves the server.
  const shown = new Set(columns.map((c) => c.key));
  for (const r of rows) r.cells = Object.fromEntries(Object.entries(r.cells).filter(([k]) => shown.has(k)));
  return { columns, rows };
}

type TaskRecord = {
  task: TaskLike & { id: string; createdById: string | null; collaboratorIds?: unknown; entryDate?: string | null; createdAt?: Date | string | null };
  createdBy: string | null;
  investorName: string | null;
  leadName: string | null;
};

/** A page of the Tasks list as a sheet. A row is locked where the task's own save would refuse it. */
export async function taskSheet(tx: Tx, session: SessionUser, records: TaskRecord[], flags: Record<string, unknown>): Promise<SheetData> {
  const editsAll = can(session.roles, "task.edit.all", session.permissions);
  const scope = workScopeOf(flags);
  const me = session.userId;
  const rows = records.map((r): SheetRow => {
    const t = r.task;
    const mine = t.assigneeId === me || t.createdById === me;
    const shared = worksOnTask(t as never, me) || taskChecklist(t.meta).some((c) => c.assigneeId === me);
    const locks: Record<string, string> = {};
    if (!editsAll && !mine && !shared) locks["*"] = "This task is not yours to change";
    else if (!editsAll && flags[OWN_STEP_FLAG] === true && isStepOnly(t as never, me)) locks["*"] = "Only your own sub-task is yours here. Open the task";
    if (!editsAll && !mine && collaboratorsOf(t as never).includes(me)) locks.assigneeId = "Only the assigned person or the creator can change it";
    return {
      id: t.id,
      href: `/dashboard/tasks/${t.id}`,
      cells: {
        ...taskCells(t, scope),
        client: r.investorName ?? r.leadName ?? "",
        assignedBy: r.createdBy ?? "System",
        entryDate: t.entryDate ?? indiaDate(t.createdAt),
      },
      allow: { status: statusBoxOf(t, scope).options.map((o) => o.value) },
      ...(Object.keys(locks).length ? { locks } : {}),
    };
  });
  const columns = taskSheetColumns({ rows, ...(await loadPeople(tx, session.tenantId)), workStatusOn: scope !== "none", clearDescription: flags[TASK_CLEAR_DESCRIPTION_FLAG] === true });
  const shown = new Set(columns.map((c) => c.key));
  for (const row of rows) row.cells = Object.fromEntries(Object.entries(row.cells).filter(([k]) => shown.has(k)));
  return { columns, rows };
}

type EntryRecord = EntryLike & {
  id: string; clientName: string; productType: string; totalAmount: string | number;
  lines?: Array<{ t: string; a: string; s?: string | null }> | null;
  rta: Record<string, number> | null;
};

/** A page of the Business Entries list as a sheet. A row is locked where the entry's own save would refuse it. */
export async function entrySheet(
  tx: Tx, session: SessionUser, records: EntryRecord[], productLabels: Record<string, string>, flags: Record<string, unknown>,
): Promise<SheetData> {
  const roles = rolesWithoutSharedBook(session.roles);
  const editsAll = can(roles, "investor.view.all", session.permissions) || can(roles, "reports.business", session.permissions);
  const rows = records.map((e): SheetRow => {
    const counted = e.status === "confirmed" || e.status === "emailed";
    const rta = counted ? entryRtaStatus(e.rta) : null;
    return {
      id: e.id,
      href: `/dashboard/business-entries/${e.id}`,
      cells: {
        ...entryCells(e),
        name: e.clientName,
        product: productLabels[e.productType] ?? e.productType,
        schemes: (e.lines ?? []).map((l) => `${lineTypeLabel(l.t)} ${formatINR(Number(l.a))}${l.s ? ` · ${l.s}` : ""}`).join(", "),
        amount: String(e.totalAmount ?? "").replace(/^(-?\d+)\.0+$/, "$1"),
        rta: rta ? RTA_STATUS_LABEL[rta] : "",
      },
      ...(editsAll || e.rmId === session.userId ? {} : { locks: { "*": "Only the person who booked it can change it" } }),
    };
  });
  const lists = await loadBusinessDropdowns(tx);
  const columns = entrySheetColumns({
    rows, ...(await loadPeople(tx, session.tenantId)),
    statuses: offeredStatuses(BUSINESS_ENTRY_STATUSES, flags[ENTRY_STATUS_FLAG] === true),
    platforms: platformOptions(lists.platforms),
    associates: flags[ENTRY_ASSOCIATE_FLAG] === true ? associateOptions(lists.associates) : null,
    transactionType: flags[ENTRY_TXN_TYPE_FLAG] === true,
    businessType: flags[ENTRY_BUSINESS_TYPE_FLAG] === true,
    cheque: flags.businessEntryPhysical === true,
  });
  const shown = new Set(columns.map((c) => c.key));
  for (const row of rows) row.cells = Object.fromEntries(Object.entries(row.cells).filter(([k]) => shown.has(k)));
  return { columns, rows };
}

/** Same filters, sort and page → the same key: the grid then refreshes its rows instead of replacing them.
 *  `viewParam` is the one that says "sheet", left out of the key. */
export function sheetPageKey(sp: Record<string, string | undefined>, viewParam = "view"): string {
  return JSON.stringify(Object.entries(sp).filter(([k, v]) => !!v && k !== viewParam).sort(([a], [b]) => (a < b ? -1 : 1)));
}
