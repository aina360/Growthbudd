/**
 * FinFreedom33's Zoho → Aina: preview and load, from the read-only copy in `zoho_records`
 * (2026-12-23). A preview and a load are THE SAME CODE; a preview is rolled back (the shared
 * importers do it with their own Rollback; the loaders here do the same). Nothing here calls Zoho,
 * so a preview costs no Zoho API calls.
 *
 * Idempotent: every row it writes keeps its Zoho id (client / lead custom field, task meta, entry
 * notes "Zoho MFT-FF-…", note marker, folio zoho_record_id, ticket number), so a second run adds
 * only what is new. Nothing is sent and nothing fires: no event, no notification, no message.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { withTenant } from "@/db/client";
import { recordAudit } from "@/lib/audit";
import { activities, folios, riskProfileResponses, serviceRequests } from "@/db/schema";
import { NPS_QUESTION_KEY } from "@/lib/support/feedback-questions";
import { importZohoContacts, type ImportActor } from "../run-contacts";
import { importZohoModule } from "../run-modules";
import { importZohoMeetings } from "../run-meetings";
import { importZohoBusiness } from "../run-business";
import { importIoModule } from "../io/run";
import { ownerKey } from "../contacts";
import { zohoId } from "../values";
import type { ZohoRecord } from "../modules";
import { FF33_PULL_MODULES } from "./pull-core";
import { FF33_CUSTOM_FIELDS, ff33ContactRow, mapFf33Contact, na } from "./contacts";
import {
  ff33LeadRecord, ff33MeetingRow, mapFf33Case, mapFf33Feedback, mapFf33Folio, mapFf33RiskProfile, mapFf33Task, ownerMap, unmatchedOwners, withOwners,
  type AinaUser, type OwnerTarget, type TaskContext,
} from "./modules";
import { planFf33Deals } from "./deals";

type Rec = Record<string, unknown>;

/** What is loaded into Aina's own tables, in the order it must be loaded (clients first: everything else links to them). */
export const FF33_LOAD_MODULES = [
  "Contacts", "Leads", "Deals", "Tasks", "Events", "Calls", "Notes", "Emails", "Risk_Profiles", "RTA_Folios", "Cases", "Feedbacks",
] as const;
export type Ff33LoadModule = (typeof FF33_LOAD_MODULES)[number];

/** Kept in the read-only copy only: Aina has no table of its own for them (the client page lists them from the copy). */
export const FF33_ARCHIVE_MODULES = ["Products", "Vendors", "Client_Reviews", "Quotes"] as const;

export const FF33_LABEL: Record<string, string> = {
  ...Object.fromEntries(FF33_PULL_MODULES.map((m) => [m.api, m.label])),
  Emails: "Emails (history only, never sent)",
};

export type Ff33Result = {
  module: string;
  label: string;
  dryRun: boolean;
  /** What the read-only copy holds, against what Zoho held when the pull started. */
  mirror: { rows: number; expected: number | null };
  created: number;
  updated: number;
  already: number;
  /** Every row left out, with why. */
  skippedByReason: Array<{ reason: string; count: number }>;
  breakdown: Array<{ label: string; count: number }>;
  notes: string[];
  /** Zoho owners no Aina user matches (their rows go to the person loading, if they chose that). */
  unmatchedOwners: Array<{ owner: string; rows: number }>;
  /** The shared importer's own full answer (not stored with a job: it can be huge). */
  detail?: unknown;
  /** Rows left out, one by one, with why (the list is cut at 1,000; the counts above are exact). */
  skippedRows?: Ff33Row[];
  /** Rows brought in but worth a look (a value that could not be read, a client Zoho calls deceased). */
  warningRows?: Ff33Row[];
};

export type Ff33Row = { ref: string; name: string; reason: string };

class Rollback extends Error {
  constructor(public result: Ff33Result) {
    super("dry run");
  }
}

export type LoadOpts = { dryRun: boolean; unmatchedToMe: boolean; now?: Date; /** Tells the job screen what is being done. */ onStage?: (stage: string) => void | Promise<void> };

const rowsOf = <T>(r: unknown): T[] => ((r as { rows?: T[] }).rows ?? []) as T[];
const DAY = 864e5;

// ── reading the copy ─────────────────────────────────────────────────────────

async function readModule(tenantId: string, module: string): Promise<Rec[]> {
  return withTenant(tenantId, async (tx) =>
    rowsOf<{ data: Rec }>(await tx.execute(sql`SELECT data FROM zoho_records WHERE tenant_id = ${tenantId}::uuid AND module = ${module} ORDER BY zoho_id`)).map((r) => r.data)
  );
}

async function context(tenantId: string): Promise<{ owners: Map<string, OwnerTarget>; aina: AinaUser[]; clientsLoaded: number }> {
  return withTenant(tenantId, async (tx) => {
    const aina = rowsOf<AinaUser>(await tx.execute(sql`SELECT id, name, email FROM users WHERE tenant_id = ${tenantId}::uuid AND status <> 'offboarded'`));
    const zu = rowsOf<{ data: Rec }>(await tx.execute(sql`SELECT data FROM zoho_records WHERE tenant_id = ${tenantId}::uuid AND module = 'Users'`)).map((r) => r.data);
    const n = rowsOf<{ n: number }>(await tx.execute(sql`SELECT COUNT(*)::int AS n FROM investors WHERE tenant_id = ${tenantId}::uuid AND custom_fields->>'cf_zoho_record_id' IS NOT NULL`))[0]?.n ?? 0;
    return { owners: ownerMap(zu, aina), aina, clientsLoaded: n };
  });
}

async function mirrorCount(tenantId: string, module: string): Promise<number> {
  return withTenant(tenantId, async (tx) => rowsOf<{ n: number }>(await tx.execute(sql`SELECT COUNT(*)::int AS n FROM zoho_records WHERE tenant_id = ${tenantId}::uuid AND module = ${module}`))[0]?.n ?? 0);
}

const expectedOf = (module: string) => FF33_PULL_MODULES.find((m) => m.api === module)?.expected ?? null;

/** A Zoho record id → the Zoho contact it belongs to, for Deals, Cases and every module whose link is a lookup. */
async function clientIndex(tenantId: string, modules: string[]): Promise<Map<string, string>> {
  return withTenant(tenantId, async (tx) => {
    const rows = rowsOf<{ zoho_id: string; client_zoho_id: string }>(await tx.execute(sql`
      SELECT zoho_id, client_zoho_id FROM zoho_records
       WHERE tenant_id = ${tenantId}::uuid AND client_zoho_id IS NOT NULL AND module = ANY(${sql.raw(`ARRAY[${modules.map((m) => `'${m}'`).join(",")}]::text[]`)})
    `));
    return new Map(rows.map((r) => [r.zoho_id, r.client_zoho_id]));
  });
}

// ── the entry point ──────────────────────────────────────────────────────────

export async function loadFf33(actor: ImportActor, module: Ff33LoadModule, opts: LoadOpts): Promise<Ff33Result> {
  const now = opts.now ?? new Date();
  const tenantId = actor.tenantId;
  const stage = async (s: string) => {
    try {
      await opts.onStage?.(s);
    } catch {
      // progress text is a courtesy; never let it stop the work
    }
  };
  await stage("Reading the Zoho copy");
  const ctx = await context(tenantId);
  const raw = await readModule(tenantId, module);
  const base = (): Ff33Result => ({
    module, label: FF33_LABEL[module] ?? module, dryRun: opts.dryRun,
    mirror: { rows: raw.length, expected: expectedOf(module) },
    created: 0, updated: 0, already: 0, skippedByReason: [], breakdown: [], notes: [], unmatchedOwners: [],
  });
  const res = base();
  const records = raw.map((r) => withOwners(r, ctx.owners));
  res.unmatchedOwners = unmatchedOwners(raw, ctx.owners);
  if (!raw.length) res.notes.push(`Nothing has been pulled from Zoho for ${res.label} yet — run the pull first.`);
  if (module !== "Contacts" && module !== "Emails" && !ctx.clientsLoaded && opts.dryRun) {
    res.notes.push("Clients are not loaded into Aina yet, so this preview shows every link to a client as missing. Load the clients first, then preview this again.");
  }
  if (!raw.length) return res;

  const importerOpts = { dryRun: opts.dryRun, unmatchedToMe: opts.unmatchedToMe, now };
  let detail: unknown;
  await stage(`${opts.dryRun ? "Previewing" : "Loading"} ${n_(raw.length)} ${res.label} records`);
  switch (module) {
    case "Contacts": {
      const r = await importZohoContacts(actor, [], records.map(ff33ContactRow), {
        dryRun: opts.dryRun, unmatchedOwnersToMe: opts.unmatchedToMe, now, mapRow: (row, n) => mapFf33Contact(row, n), customFields: FF33_CUSTOM_FIELDS,
      });
      detail = r;
      res.created = r.created;
      res.updated = r.updated;
      res.skippedByReason = tally(r.skipped.map((s) => s.reason));
      res.skippedRows = r.skipped.map((s) => ({ ref: `row ${s.row}`, name: s.name, reason: s.reason }));
      res.warningRows = r.warnings.map((w) => ({ ref: `row ${w.row}`, name: w.name, reason: w.message }));
      res.breakdown = [
        { label: "Custom fields created", count: r.customFieldsCreated.length },
        { label: "Families created", count: r.families.created },
        { label: "Clients put into a family", count: r.families.membersLinked },
        { label: "Referrals linked", count: r.referralsLinked },
        { label: "Provisional risk profiles set", count: r.riskProfiles },
        { label: "Minors", count: r.minors },
        { label: "Warnings (kept, check them)", count: r.warnings.length },
      ];
      res.notes.push(
        "Zoho's Password and Web_Login are copied as ordinary text custom fields (the owner's choice): anyone who may open a client can read them.",
        "Zoho's AUM, SIP and folio-count figures are kept as custom fields labelled (Zoho snapshot); Aina's own AUM and SIP book come only from the registrars' files.",
        "Bank accounts are kept masked (last four digits) as everywhere in Aina; the full number stays only in the read-only Zoho copy.",
        "Clients Zoho marks Dead keep that in Living Status (Zoho); Zoho holds no date of death, so no SIP is stopped and no demise date is set.",
      );
      break;
    }
    case "Leads": {
      const r = await importZohoModule(actor, "Leads", records.map(ff33LeadRecord), importerOpts);
      detail = r;
      fromModuleResult(res, r);
      break;
    }
    case "Calls": {
      const r = await importZohoModule(actor, "Calls", records, importerOpts);
      detail = r;
      fromModuleResult(res, r);
      break;
    }
    case "Tasks": {
      const tctx: TaskContext = { dealClient: await clientIndex(tenantId, ["Deals"]), caseClient: await clientIndex(tenantId, ["Cases"]) };
      const r = await importZohoModule(actor, "Query_Tracker", records, { ...importerOpts, mapTask: (x: ZohoRecord) => mapFf33Task(x, tctx) });
      detail = r;
      fromModuleResult(res, r);
      res.notes.push("A task still open and more than 30 days past its due date comes in closed (cancelled) with its Zoho status in the remarks, so years-old open tasks do not sit on every dashboard as overdue.");
      break;
    }
    case "Events": {
      const r = await importZohoMeetings(actor, records.map(ff33MeetingRow), { dryRun: opts.dryRun, unmatchedHostsToMe: opts.unmatchedToMe, now, parity: true });
      detail = r;
      res.created = r.created;
      res.updated = r.updated;
      res.skippedByReason = r.skippedByReason;
      res.skippedRows = r.skipped.map((s) => ({ ref: `row ${s.row}`, name: s.name, reason: s.reason }));
      res.breakdown = [
        ...r.statuses.map((s) => ({ label: `Status ${s.value || "(blank)"} → ${s.to}`, count: s.count })),
        { label: "Linked to a lead", count: r.withLead },
        { label: "Recorded by name only", count: r.withName },
      ];
      break;
    }
    case "Deals": {
      const plan = planFf33Deals(records, now);
      const r = await importZohoBusiness(actor, { parent: [], sip: [], purchase: [] }, { dryRun: opts.dryRun, unmatchedOwnersToMe: opts.unmatchedToMe, plan });
      detail = { ...r, stages: plan.stages, unmatchedTypes: plan.unmatchedTypes };
      res.created = r.created;
      res.skippedByReason = r.skippedByReason;
      res.skippedRows = [
        ...plan.skipped.map((s) => ({ ref: s.mft, name: "", reason: s.reason })),
        ...r.unlinked.map((u) => ({ ref: u.mft, name: u.client, reason: `Kept without a client: ${u.reason}` })),
      ];
      res.breakdown = [
        ...plan.stages.map((s) => ({ label: `Stage ${s.value}`, count: s.count })),
        ...r.byProduct.map((p) => ({ label: `Product ${p.value}`, count: p.count })),
        { label: "Entries linked to a client", count: r.clients.byId + r.clients.byName },
        { label: "Entries with no client found (kept, unlinked)", count: r.clients.unlinked },
        ...plan.unmatchedTypes.map((t) => ({ label: `Line type not recognised: ${t.value}`, count: t.count })),
      ];
      res.notes.push(
        "Counted (confirmed): Trx Approved and Trx Reconciled and Updated. Never counted: Trx Rejected. Draft (not counted until a person confirms): Trx Link, Trx Retrigger and every stage before a transaction.",
        `Gross counted in the CRM ₹${Math.round(r.totals.gross).toLocaleString("en-IN")}, redemptions ₹${Math.round(r.totals.redemption).toLocaleString("en-IN")} (confirmed entries only).`,
      );
      break;
    }
    case "Notes": {
      // A note on an event, call, deal or case belongs to that record's client: tell the shared note importer which.
      const parentClient = await clientIndex(tenantId, ["Events", "Calls", "Deals", "Cases", "Tasks", "Quotes", "Risk_Profiles", "Client_Reviews", "RTA_Folios", "Feedbacks"]);
      const withClient = records.map((n) => {
        const pid = zohoId(((n.Parent_Id ?? {}) as Rec).id);
        const c = parentClient.get(pid);
        return c ? { ...n, _clientZohoId: c } : n;
      });
      const r = (await importIoModule(actor, "IO_Notes", withClient, { ...importerOpts, refill: false })) as { created: number; updated: number; already: number; skippedByReason: Array<{ reason: string; count: number }>; breakdown: Array<{ label: string; count: number }>; notes: string[] };
      detail = r;
      res.created = r.created;
      res.updated = r.updated;
      res.already = r.already;
      res.skippedByReason = r.skippedByReason;
      res.breakdown = r.breakdown;
      res.notes.push(...r.notes);
      break;
    }
    case "Emails":
      await ownLoad(actor, module, res, raw, now, opts.dryRun, loadEmails);
      break;
    case "Risk_Profiles":
      await ownLoad(actor, module, res, records, now, opts.dryRun, loadRiskProfiles);
      break;
    case "RTA_Folios":
      await ownLoad(actor, module, res, records, now, opts.dryRun, loadFolios);
      break;
    case "Cases":
      await ownLoad(actor, module, res, records, now, opts.dryRun, loadCases);
      break;
    case "Feedbacks":
      await ownLoad(actor, module, res, records, now, opts.dryRun, loadFeedbacks);
      break;
  }
  if (detail !== undefined) res.detail = detail;
  await stage(opts.dryRun ? "Finishing the preview" : "Marking the records as loaded");

  if (!opts.dryRun) {
    await withTenant(tenantId, async (tx) => {
      await tx.execute(sql`UPDATE zoho_records SET loaded_at = now() WHERE tenant_id = ${tenantId}::uuid AND module = ${module}`);
      // The plaintext credentials live on in the client's custom fields only (the owner's choice): the copy drops them.
      if (module === "Contacts") {
        await tx.execute(sql`UPDATE zoho_records SET data = data - 'Password' - 'Web_Login' WHERE tenant_id = ${tenantId}::uuid AND module = 'Contacts'`);
      }
      await recordAudit(tx, {
        tenantId, actorUserId: actor.userId, action: "zoho_ff33.load", entityType: "zoho_import", entityId: tenantId,
        meta: { module, created: res.created, updated: res.updated, already: res.already, skipped: res.skippedByReason.reduce((n, s) => n + s.count, 0) },
      });
    });
  }
  return res;
}

const n_ = (v: number) => v.toLocaleString("en-IN");

function tally(reasons: string[]): Array<{ reason: string; count: number }> {
  const m = new Map<string, number>();
  for (const r of reasons) m.set(r, (m.get(r) ?? 0) + 1);
  return [...m.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
}

function fromModuleResult(res: Ff33Result, r: { created: number; updated: number; already: number; skippedByReason: Array<{ reason: string; count: number }>; breakdown: Array<{ label: string; count: number }>; notes: string[] }) {
  res.created = r.created;
  res.updated = r.updated;
  res.already = r.already;
  res.skippedByReason = r.skippedByReason;
  res.breakdown = r.breakdown;
  res.notes.push(...r.notes);
}

// ── loaders for what the shared importers do not cover ───────────────────────

type Ctx = {
  tx: Tx;
  tenantId: string;
  actor: ImportActor;
  now: Date;
  users: Array<{ id: string; name: string; email: string; branch_id: string | null }>;
  userId: (owner: string) => string | null;
  clientOf: Map<string, { id: string; name: string; phone: string | null; branch_id: string | null; rm_id: string | null }>;
  leadOf: Map<string, { id: string; name: string; phone: string | null }>;
  skip: (reason: string) => void;
  count: (label: string) => void;
  result: Ff33Result;
};

async function ownLoad(
  actor: ImportActor, module: string, res: Ff33Result, records: Rec[], now: Date, dryRun: boolean,
  fn: (c: Ctx, records: Rec[]) => Promise<void>,
): Promise<void> {
  const skipped = new Map<string, number>();
  const tallyMap = new Map<string, number>();
  const run = async (tx: Tx) => {
    const users = rowsOf<Ctx["users"][number]>(await tx.execute(sql`SELECT id, name, email, branch_id FROM users WHERE tenant_id = ${actor.tenantId}::uuid AND status <> 'offboarded'`));
    const byKey = new Map<string, (typeof users)[number]>();
    for (const u of users) {
      if (u.name) byKey.set(ownerKey(u.name), u);
      if (u.email) byKey.set(ownerKey(u.email), u);
    }
    const clients = rowsOf<{ id: string; name: string; phone: string | null; branch_id: string | null; rm_id: string | null; zoho_id: string }>(await tx.execute(sql`
      SELECT id, name, phone, branch_id, rm_id, custom_fields->>'cf_zoho_record_id' AS zoho_id FROM investors
       WHERE tenant_id = ${actor.tenantId}::uuid AND deleted_at IS NULL AND merged_into_id IS NULL AND custom_fields->>'cf_zoho_record_id' IS NOT NULL
    `));
    const leads = rowsOf<{ id: string; name: string; phone: string | null; zoho_id: string }>(await tx.execute(sql`
      SELECT id, name, phone, custom_fields->>'cf_zoho_record_id' AS zoho_id FROM leads
       WHERE tenant_id = ${actor.tenantId}::uuid AND custom_fields->>'cf_zoho_record_id' IS NOT NULL
    `));
    const c: Ctx = {
      tx, tenantId: actor.tenantId, actor, now, users,
      userId: (owner) => (owner ? byKey.get(ownerKey(owner))?.id ?? actor.userId : null),
      clientOf: new Map(clients.map((x) => [x.zoho_id, x])),
      leadOf: new Map(leads.map((x) => [x.zoho_id, x])),
      skip: (r) => skipped.set(r, (skipped.get(r) ?? 0) + 1),
      count: (l) => tallyMap.set(l, (tallyMap.get(l) ?? 0) + 1),
      result: res,
    };
    await fn(c, records);
    res.skippedByReason = [...skipped.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
    res.breakdown = [...tallyMap.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
    if (dryRun) throw new Rollback(res);
  };
  try {
    await withTenant(actor.tenantId, run, { userId: actor.userId, branchId: actor.branchId ?? undefined, roles: actor.roles });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }
}

async function insertAll<T>(tx: Tx, table: Parameters<Tx["insert"]>[0], rows: T[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 500) {
    const batch = rows.slice(i, i + 500);
    if (batch.length) await tx.insert(table).values(batch as never);
  }
}

const SCORE_BY_CATEGORY = { conservative: 13, moderate: 24, aggressive: 35, very_aggressive: 40 } as const;

/** Zoho's own Risk Profiles (the questionnaire a client answered in Zoho). The category is Zoho's, not re-worked from a score. */
async function loadRiskProfiles(c: Ctx, records: Rec[]): Promise<void> {
  const { tx, tenantId, now, result } = c;
  const mapped = records.map(mapFf33RiskProfile);
  const done = new Set(
    rowsOf<{ z: string }>(await tx.execute(sql`
      SELECT substring(rm_remarks from 'Zoho risk profile ([0-9]+)') AS z FROM risk_profile_responses
       WHERE tenant_id = ${tenantId}::uuid AND rm_remarks LIKE 'Zoho risk profile %'
    `)).map((r) => r.z)
  );
  const latest = new Map<string, (typeof mapped)[number]>();
  const rows: Array<typeof riskProfileResponses.$inferInsert> = [];
  for (const m of mapped) {
    if (done.has(m.zohoId)) { result.already++; continue; }
    if (!m.category) { c.skip(m.zohoBand ? `Category "${m.zohoBand}" is not one Aina knows` : "No category on the Zoho profile"); continue; }
    const client = c.clientOf.get(m.clientZohoId);
    if (!client) { c.skip(m.clientZohoId ? "Client not in Aina" : "No client on the Zoho profile"); continue; }
    if (!m.signedAt) { c.skip("No date on the Zoho profile"); continue; }
    c.count(`Zoho ${m.zohoBand} → ${m.category.replace("_", " ")}`);
    rows.push({
      tenantId, investorId: client.id,
      profileDate: m.signedAt.toISOString().slice(0, 10),
      finalCategory: m.category,
      totalScore: m.score || SCORE_BY_CATEGORY[m.category],
      responses: m.responses,
      signedAt: m.signedAt,
      signedByName: client.name,
      nextReviewAt: new Date(m.signedAt.getTime() + 365 * DAY).toISOString().slice(0, 10),
      verificationMethod: "rm_entry",
      rmRemarks: `Zoho risk profile ${m.zohoId} · Zoho category: ${m.zohoBand}${m.score ? ` · Zoho score ${m.score}` : ""}${m.note ? ` · ${m.note}` : ""}`,
      provisional: false,
      basis: "zoho_import",
      createdById: c.userId(m.owner),
    } as unknown as typeof riskProfileResponses.$inferInsert);
    const prev = latest.get(client.id);
    if (!prev || prev.signedAt!.getTime() < m.signedAt.getTime()) latest.set(client.id, m);
    result.created++;
  }
  await insertAll(tx, riskProfileResponses, rows);
  // The client's own profile: the latest Zoho one, unless the client answered Aina's own questionnaire after it.
  for (const [investorId, m] of latest) {
    const res = await tx.execute(sql`
      UPDATE investors SET
             risk_profile = ${m.category}, risk_profile_score = ${m.score || SCORE_BY_CATEGORY[m.category!]},
             risk_profile_signed_at = ${m.signedAt!.toISOString()}::timestamptz, risk_profile_provisional = false,
             risk_profile_version = COALESCE(risk_profile_version, 0) + 1, updated_at = now()
       WHERE tenant_id = ${tenantId}::uuid AND id = ${investorId}::uuid
         AND NOT EXISTS (
           SELECT 1 FROM risk_profile_responses r
            WHERE r.tenant_id = ${tenantId}::uuid AND r.investor_id = ${investorId}::uuid
              AND r.verification_method IN ('client_link', 'client_otp', 'client_physical') AND r.signed_at > ${m.signedAt!.toISOString()}::timestamptz)
      RETURNING id
    `);
    if (rowsOf(res).length) result.updated++;
  }
  void now;
  result.notes.push(`${result.updated} clients now carry their latest Zoho profile as their risk profile (a profile the client answered in Aina after it is never replaced).`);
}

/** Zoho's RTA Folios → folios on the client's portfolio. Zoho's units and values are a SNAPSHOT: they never feed Aina's AUM. */
async function loadFolios(c: Ctx, records: Rec[]): Promise<void> {
  const { tx, tenantId, result } = c;
  const have = new Map(
    rowsOf<{ id: string; z: string; snap: unknown }>(await tx.execute(sql`
      SELECT id, zoho_record_id AS z, zoho_snapshot AS snap FROM folios WHERE tenant_id = ${tenantId}::uuid AND zoho_record_id IS NOT NULL
    `)).map((r) => [r.z, r])
  );
  const rows: Array<typeof folios.$inferInsert> = [];
  for (const raw of records) {
    const m = mapFf33Folio(raw);
    if (!m.zohoId) { c.skip("No Zoho id"); continue; }
    const had = have.get(m.zohoId);
    if (had) {
      if (JSON.stringify(had.snap ?? {}) === JSON.stringify(m.snapshot)) { result.already++; continue; }
      await tx.execute(sql`UPDATE folios SET zoho_snapshot = ${JSON.stringify(m.snapshot)}::jsonb, updated_at = now() WHERE tenant_id = ${tenantId}::uuid AND id = ${had.id}::uuid`);
      result.updated++;
      c.count("Folio snapshot refreshed from Zoho");
      continue;
    }
    const client = c.clientOf.get(m.clientZohoId);
    if (!client) { c.skip(m.clientZohoId ? "Client not in Aina" : "No client on the Zoho folio"); continue; }
    c.count(m.schemeName ? "Folio with a scheme" : "Folio with no scheme named");
    rows.push({
      tenantId, investorId: client.id,
      folioNumber: m.folioNumber || `ZOHO-${m.zohoId}`,
      amcCode: `ZOHO:${m.zohoId}`,
      amcName: m.amc || "Zoho folio",
      aum: "0",
      schemes: [],
      details: { source: "zoho", zohoFolioNumber: m.folioNumber, scheme: m.schemeName },
      zohoRecordId: m.zohoId,
      zohoSnapshot: m.snapshot,
    } as typeof folios.$inferInsert);
    result.created++;
  }
  await insertAll(tx, folios, rows);
  result.notes.push(
    "These folios carry Zoho's figures as a snapshot only (units, value, cost, CAGR). They hold no scheme units, so Aina's AUM does not count them; a registrar file brings the real folio, which will sit beside this one.",
  );
}

/** Zoho Cases → service requests (a record of the case: no event, no acknowledgement to the client). */
async function loadCases(c: Ctx, records: Rec[]): Promise<void> {
  const { tx, tenantId, now, result } = c;
  const have = new Set(rowsOf<{ t: string }>(await tx.execute(sql`SELECT ticket_no AS t FROM service_requests WHERE tenant_id = ${tenantId}::uuid AND ticket_no LIKE 'ZC-%'`)).map((r) => r.t));
  const rows: Array<typeof serviceRequests.$inferInsert> = [];
  for (const raw of records) {
    const m = mapFf33Case(raw);
    if (have.has(m.ticketNo)) { result.already++; continue; }
    const client = c.clientOf.get(m.clientZohoId);
    c.count(client ? `Case → ${m.status}` : "Case with no client found (kept, unlinked)");
    const closed = m.status === "closed" || m.status === "resolved";
    rows.push({
      tenantId, ticketNo: m.ticketNo, investorId: client?.id ?? null, type: "other", channel: m.channel,
      subject: m.subject, description: m.description || null, status: m.status, priority: m.priority,
      assignedToUserId: c.userId(m.owner), receivedAt: m.createdAt ?? now,
      resolvedAt: closed ? m.createdAt ?? now : null,
      remarks: m.remarks, requesterName: client ? null : m.clientName || null,
      timeline: [{ at: (m.createdAt ?? now).toISOString(), by: "Zoho import", event: "Brought in from Zoho Cases" }],
      createdAt: m.createdAt ?? now, updatedAt: now,
    } as typeof serviceRequests.$inferInsert);
    result.created++;
  }
  await insertAll(tx, serviceRequests, rows);
}

/** Zoho Feedbacks → closed feedback requests (the same shape the website feedback form files). */
async function loadFeedbacks(c: Ctx, records: Rec[]): Promise<void> {
  const { tx, tenantId, now, result } = c;
  const have = new Set(rowsOf<{ z: string }>(await tx.execute(sql`
    SELECT substring(remarks from 'Zoho feedback ([0-9]+)') AS z FROM service_requests WHERE tenant_id = ${tenantId}::uuid AND type = 'feedback' AND remarks LIKE 'Zoho feedback %'
  `)).map((r) => r.z));
  const rows: Array<typeof serviceRequests.$inferInsert> = [];
  for (const raw of records) {
    const m = mapFf33Feedback(raw);
    if (have.has(m.zohoId)) { result.already++; continue; }
    const client = c.clientOf.get(m.clientZohoId);
    const at = m.at ?? now;
    // Zoho's four satisfaction answers are 1–5; Aina's questionnaire is 0–10, so they are doubled and the Zoho word kept.
    const answers = [
      ...(m.nps !== null ? [{ key: NPS_QUESTION_KEY, label: "How likely are you to recommend our services?", score: m.nps }] : []),
      ...m.answers.map((a) => ({ key: a.key, label: a.label, score: a.score * 2 })),
    ];
    c.count(client ? "Feedback linked to the client" : "Feedback with no client found (kept, unlinked)");
    rows.push({
      tenantId, ticketNo: `ZF-${m.zohoId.slice(-8)}`, investorId: client?.id ?? null, type: "feedback", channel: "form",
      subject: `Feedback from ${m.clientName || "a client"}${m.nps !== null ? ` (NPS: ${m.nps})` : ""}`.slice(0, 300),
      description: [m.comment, "", "— Brought in from Zoho Feedbacks —", m.rmName ? `RM: ${m.rmName}` : "", m.email ? `Email: ${m.email}` : "", m.mobile ? `Mobile: ${m.mobile}` : ""].filter((x, i) => x || i === 1).join("\n"),
      status: "closed", resolvedAt: at, respondedAt: at,
      priority: m.nps !== null && m.nps <= 6 ? "high" : "normal",
      assignedToUserId: c.userId(m.owner),
      csatRating: m.nps, csatComment: m.comment || null, csatResponses: answers, csatAt: at,
      remarks: `Zoho feedback ${m.zohoId}`, requesterName: client ? null : m.clientName || null,
      timeline: [{ at: at.toISOString(), by: m.clientName || "Zoho import", event: "Feedback brought in from Zoho" }],
      receivedAt: at, createdAt: at, updatedAt: now,
    } as typeof serviceRequests.$inferInsert);
    result.created++;
  }
  await insertAll(tx, serviceRequests, rows);
}

/** Zoho emails (the list per client / lead: subject, parties, time and Zoho's own snippet) → email entries on the client's timeline. NEVER sent. */
async function loadEmails(c: Ctx, records: Rec[]): Promise<void> {
  const { tx, tenantId, now, result } = c;
  const seen = new Set(rowsOf<{ z: string }>(await tx.execute(sql`
    SELECT substring(notes from 'Zoho email ([^]]+)]') AS z FROM activities WHERE tenant_id = ${tenantId}::uuid AND kind = 'email' AND notes LIKE '%[Zoho email %'
  `)).map((r) => r.z));
  const party = (v: unknown) => (Array.isArray(v) ? v : v ? [v] : []).map((p) => (p && typeof p === "object" ? na((p as Rec).email) || na((p as Rec).user_name) : na(p))).filter(Boolean).join(", ");
  const rows: Array<typeof activities.$inferInsert> = [];
  for (const e of records) {
    const id = na(e.message_id) || na(e.id);
    if (!id) { c.skip("No message id"); continue; }
    if (seen.has(id)) { result.already++; continue; }
    seen.add(id);
    const parentId = na(e._parentId);
    const client = parentId ? c.clientOf.get(parentId) : undefined;
    const lead = !client && parentId ? c.leadOf.get(parentId) : undefined;
    const subject = client ?? lead;
    if (!subject) { c.skip("Client / lead not in Aina"); continue; }
    const at = new Date(na(e.time) || na(e.sent_time) || na(e.date) || "");
    const when = Number.isNaN(at.getTime()) ? now : at;
    const sent = e.sent === true || /sent/i.test(String(e.status ?? ""));
    c.count(client ? "Email on a client" : "Email on a lead");
    rows.push({
      tenantId, branchId: client && "branch_id" in client ? client.branch_id : null,
      subjectType: client ? "investor" : "lead", subjectId: subject.id, subjectName: subject.name, subjectPhone: subject.phone,
      kind: "email", direction: sent ? "outbound" : e.sent === false ? "inbound" : null,
      subject: na(e.subject).slice(0, 300) || "(no subject)",
      notes: [`From: ${party(e.from)}`, `To: ${party(e.to)}`, na(e.summary), `[Zoho email ${id}]`].filter(Boolean).join("\n").slice(0, 8000),
      occurredAt: when, createdAt: when, updatedAt: now,
    } as typeof activities.$inferInsert);
    result.created++;
  }
  await insertAll(tx, activities, rows);
  result.notes.push("History only: nothing is sent. Zoho's list gives the subject, the people, the time and a short snippet; the full message bodies are not copied.");
}

