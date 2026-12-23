/**
 * FinFreedom33's Zoho CRM → Aina: the PULL (2026-12-23). Read-only on Zoho — every call here is a GET.
 *
 * Each worker tick (workers/zoho-pull.ts, ~45 s of work) takes every module whose pull is running
 * and reads Zoho's Records API with the firm's own OAuth connection:
 *
 *   module  → field groups (≤ 50 fields a call) → pages of 200 (page_token)
 *
 * Every record's JSON is kept in `zoho_records` (merged on the record id across field groups), so
 * the preview and the load never call Zoho. A second pull asks only for what changed since the last
 * one finished (If-Modified-Since), which is the catch-up run before Zoho is retired.
 *
 * The daily call budget is the firm's `zoho_attachment_jobs` row — the SAME one the attachments
 * copy spends, because Zoho's limit is one limit for the whole account.
 *
 * Emails have no bulk read in Zoho: they are read per Contact / Lead (the related list), one call
 * each, as the pseudo-module "Emails" — a long background job that spends the budget over days.
 */

import { sql } from "drizzle-orm";
import { withSystem, withTenant, type Tx } from "@/db/client";
import { getZohoConnection, type ZohoConnection } from "@/lib/integrations/zoho/credentials";
import { accessTokenFor } from "@/lib/integrations/zoho/client";
import { apiDomain } from "@/lib/integrations/zoho/datacenters";
import { indiaDay, isLimitError } from "../attachments/core";
import {
  FF33_PULL_MODULES,
  PAGE_SIZE,
  fieldGroups,
  ifModifiedSince,
  linkIds,
  modifiedAt,
  nextCursor,
  parseListAnswer,
  pullProgress,
  readableFields,
  recordId,
  type FieldMeta,
  type PullCursor,
} from "./pull-core";

/** Modules the job rows may name: the record modules, the users list and the email history. */
export const PULL_JOB_MODULES = ["Users", ...FF33_PULL_MODULES.map((m) => m.api), "Emails"] as const;
export type PullJobModule = (typeof PULL_JOB_MODULES)[number];

class LimitHit extends Error {
  constructor(message: string, readonly byZoho: boolean) {
    super(message);
  }
}

type Ctx = { tenantId: string; conn: ZohoConnection; calls: number; budget: number; deadline: number };
type Rec = Record<string, any>;
const rowsOf = <T = Rec>(r: { rows: unknown[] }): T[] => r.rows as T[];

/** One GET against Zoho. Counts the call; stops cleanly at the budget or at Zoho's own limit. */
async function zohoGet(ctx: Ctx, path: string, headers: Record<string, string> = {}): Promise<{ status: number; json: any }> {
  if (ctx.calls >= ctx.budget) throw new LimitHit("Today's Zoho call budget is used up — the pull carries on tomorrow.", false);
  ctx.calls++;
  const token = await accessTokenFor(ctx.conn);
  const res = await fetch(`${apiDomain(ctx.conn.dataCenter)}${path}`, {
    method: "GET",
    headers: { Authorization: `Zoho-oauthtoken ${token}`, ...headers },
    signal: AbortSignal.timeout(120_000),
  });
  if (res.status === 204 || res.status === 304) return { status: res.status, json: null };
  const json = await res.json().catch(() => ({}));
  if (isLimitError(res.status, json)) throw new LimitHit("Zoho's daily API limit is reached — the pull carries on tomorrow.", true);
  return { status: res.status, json };
}

// ── job rows ─────────────────────────────────────────────────────────────────

export type PullJob = {
  module: string;
  state: "idle" | "running" | "paused" | "done";
  fieldGroup: number;
  pageToken: string | null;
  pageNo: number;
  pulled: number;
  calls: number;
  lastFullPullAt: string | null;
  currentStartedAt: string | null;
  lastError: string | null;
  lastRunAt: string | null;
};

const jobOf = (r: Rec): PullJob => ({
  module: r.module,
  state: r.state,
  fieldGroup: Number(r.field_group),
  pageToken: r.page_token ?? null,
  pageNo: Number(r.page_no),
  pulled: Number(r.pulled),
  calls: Number(r.calls),
  lastFullPullAt: r.last_full_pull_at ?? null,
  currentStartedAt: r.current_started_at ?? null,
  lastError: r.last_error ?? null,
  lastRunAt: r.last_run_at ?? null,
});

const JOB_COLUMNS = sql`module, state, field_group, page_token, page_no, pulled, calls, last_full_pull_at::text AS last_full_pull_at,
       current_started_at::text AS current_started_at, last_error, last_run_at::text AS last_run_at`;

export type PullStatus = {
  connected: boolean;
  callsToday: number;
  dailyLimit: number;
  modules: Array<{
    module: string;
    label: string;
    expected: number | null;
    job: PullJob | null;
    /** Records of this module now held in Aina's copy. */
    held: number;
    progress: number | null;
  }>;
};

export async function pullStatus(tenantId: string): Promise<PullStatus> {
  return withTenant(tenantId, async (tx) => {
    const conn = await getZohoConnection(tx, tenantId);
    const jobs = rowsOf(await tx.execute(sql`SELECT ${JOB_COLUMNS} FROM zoho_pull_jobs WHERE tenant_id = ${tenantId}::uuid`)).map(jobOf);
    const held = new Map(
      rowsOf(await tx.execute(sql`SELECT module, count(*)::int AS n FROM zoho_records WHERE tenant_id = ${tenantId}::uuid GROUP BY module`)).map((r) => [String(r.module), Number(r.n)])
    );
    const budget = rowsOf(await tx.execute(sql`SELECT daily_limit, calls_day::text AS calls_day, calls_used FROM zoho_attachment_jobs WHERE tenant_id = ${tenantId}::uuid`))[0];
    const names = [{ api: "Users", label: "Zoho users", expected: 12 }, ...FF33_PULL_MODULES, { api: "Emails", label: "Email history (per client / lead)", expected: undefined }];
    return {
      connected: !!conn,
      callsToday: budget && budget.calls_day === indiaDay() ? Number(budget.calls_used) : 0,
      dailyLimit: budget ? Number(budget.daily_limit) : 20000,
      modules: names.map((m) => {
        const job = jobs.find((j) => j.module === m.api) ?? null;
        const n = held.get(m.api) ?? 0;
        return { module: m.api, label: m.label, expected: m.expected ?? null, job, held: n, progress: pullProgress(n, m.expected, job?.state === "done") };
      }),
    };
  });
}

/**
 * Start (or restart) the pull of the named modules; `full` forgets "last pull finished at" and
 * reads everything again, otherwise a module that has been pulled before reads only what changed.
 */
export async function startPull(tenantId: string, modules: readonly string[], opts: { full?: boolean; dailyLimit?: number } = {}): Promise<string[]> {
  const wanted = modules.filter((m): m is PullJobModule => (PULL_JOB_MODULES as readonly string[]).includes(m));
  await withTenant(tenantId, async (tx) => {
    // The shared daily budget row (also the attachments copy's).
    const limit = opts.dailyLimit && opts.dailyLimit >= 1000 && opts.dailyLimit <= 200_000 ? Math.round(opts.dailyLimit) : null;
    await tx.execute(sql`
      INSERT INTO zoho_attachment_jobs (tenant_id, state, daily_limit) VALUES (${tenantId}::uuid, 'idle', ${limit ?? 20000})
      ON CONFLICT (tenant_id) DO UPDATE SET daily_limit = COALESCE(${limit}::int, zoho_attachment_jobs.daily_limit), updated_at = now()
    `);
    for (const m of wanted) {
      await tx.execute(sql`
        INSERT INTO zoho_pull_jobs (tenant_id, module, state, current_started_at)
        VALUES (${tenantId}::uuid, ${m}, 'running', now())
        ON CONFLICT (tenant_id, module) DO UPDATE SET
          state = 'running', field_group = 0, page_token = NULL, page_no = 0, pulled = 0,
          current_started_at = now(), last_error = NULL,
          last_full_pull_at = CASE WHEN ${!!opts.full}::boolean THEN NULL ELSE zoho_pull_jobs.last_full_pull_at END,
          updated_at = now()
      `);
    }
  });
  return wanted;
}

export async function pausePull(tenantId: string, modules?: readonly string[]): Promise<void> {
  await withTenant(tenantId, (tx) =>
    tx.execute(sql`
      UPDATE zoho_pull_jobs SET state = 'paused', updated_at = now()
       WHERE tenant_id = ${tenantId}::uuid AND state = 'running'
         AND (${modules ? 1 : 0}::int = 0 OR module = ANY(${`{${(modules ?? []).join(",")}}`}::text[]))
    `)
  );
}

// ── storing what Zoho sent ───────────────────────────────────────────────────

type StoreRow = { id: string; data: Rec; client: string | null; lead: string | null; modified: string | null };

/** Merge a page of records into the copy: a new field group adds its fields; a changed record is marked to load again. */
async function storeRecords(tx: Tx, tenantId: string, module: string, rows: StoreRow[]): Promise<void> {
  if (!rows.length) return;
  const seen = new Set<string>();
  const unique = rows.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
  await tx.execute(sql`
    INSERT INTO zoho_records (tenant_id, module, zoho_id, data, client_zoho_id, lead_zoho_id, zoho_modified_at, pulled_at)
    SELECT ${tenantId}::uuid, ${module}, v.id, v.data, v.client, v.lead, v.modified, now()
      FROM jsonb_to_recordset(${JSON.stringify(unique)}::jsonb) AS v(id text, data jsonb, client text, lead text, modified timestamptz)
    ON CONFLICT (tenant_id, module, zoho_id) DO UPDATE SET
      data = zoho_records.data || EXCLUDED.data,
      client_zoho_id = COALESCE(EXCLUDED.client_zoho_id, zoho_records.client_zoho_id),
      lead_zoho_id = COALESCE(EXCLUDED.lead_zoho_id, zoho_records.lead_zoho_id),
      zoho_modified_at = COALESCE(EXCLUDED.zoho_modified_at, zoho_records.zoho_modified_at),
      loaded_at = CASE WHEN zoho_records.data @> EXCLUDED.data THEN zoho_records.loaded_at ELSE NULL END,
      pulled_at = now(), updated_at = now()
  `);
}

const toStore = (module: string, records: Array<Rec>): StoreRow[] =>
  records
    .map((r) => {
      const id = recordId(r);
      if (!id) return null;
      const l = linkIds(module, r);
      return { id, data: r, client: l.clientZohoId, lead: l.leadZohoId, modified: modifiedAt(r)?.toISOString() ?? null };
    })
    .filter((x): x is StoreRow => !!x);

// ── one module ───────────────────────────────────────────────────────────────

/** Notes (and any module whose field list Zoho will not give) are read with a fixed list. */
const FALLBACK_FIELDS: Record<string, string[]> = {
  Notes: ["Note_Title", "Note_Content", "Parent_Id", "Owner", "Created_By", "Modified_By", "Created_Time", "Modified_Time", "$se_module"],
};

const fieldCache = new Map<string, { at: number; fields: string[] }>();
const FIELD_TTL_MS = 60 * 60_000;

async function fieldsOf(ctx: Ctx, module: string): Promise<string[]> {
  const key = `${ctx.tenantId}:${module}`;
  const hit = fieldCache.get(key);
  if (hit && Date.now() - hit.at < FIELD_TTL_MS) return hit.fields;
  const r = await zohoGet(ctx, `/crm/v8/settings/fields?module=${encodeURIComponent(module)}`);
  let fields = Array.isArray(r.json?.fields) ? readableFields(r.json.fields as FieldMeta[]) : [];
  if (!fields.length) fields = FALLBACK_FIELDS[module] ?? [];
  if (!fields.length) throw new Error(`Zoho would not list the fields of ${module} (HTTP ${r.status}${r.json?.code ? ` ${r.json.code}` : ""}).`);
  // Always ask for the modified time: it is what the next catch-up pull and the preview read.
  for (const must of ["Modified_Time", "Created_Time"]) if (!fields.includes(must) && fields.length && module !== "Users") fields.push(must);
  fieldCache.set(key, { at: Date.now(), fields });
  return fields;
}

async function saveJob(tenantId: string, module: string, patch: { cur?: PullCursor; pulled: number; calls: number; state?: string; error?: string | null; finished?: boolean }): Promise<void> {
  await withTenant(tenantId, (tx) =>
    tx.execute(sql`
      UPDATE zoho_pull_jobs SET
        field_group = ${patch.cur?.fieldGroup ?? 0}, page_token = ${patch.cur?.pageToken ?? null}, page_no = ${patch.cur?.pageNo ?? 0},
        pulled = ${patch.pulled}, calls = calls + ${patch.calls},
        state = COALESCE(${patch.state ?? null}::text, state),
        last_error = ${patch.error ?? null},
        last_full_pull_at = CASE WHEN ${!!patch.finished}::boolean THEN COALESCE(current_started_at, now()) ELSE last_full_pull_at END,
        last_run_at = now(), updated_at = now()
       WHERE tenant_id = ${tenantId}::uuid AND module = ${module}
    `)
  );
}

async function chargeCalls(tenantId: string, calls: number, error: string | null): Promise<void> {
  const today = indiaDay();
  await withTenant(tenantId, (tx) =>
    tx.execute(sql`
      UPDATE zoho_attachment_jobs SET
        calls_used = CASE WHEN calls_day = ${today}::date THEN calls_used + ${calls} ELSE ${calls} END,
        calls_day = ${today}::date,
        last_error = COALESCE(${error}::text, last_error),
        updated_at = now()
       WHERE tenant_id = ${tenantId}::uuid
    `)
  );
}

/** The Zoho users (owners of every record): one call, kept so the preview can say who each owner is. */
async function pullUsers(ctx: Ctx): Promise<number> {
  const r = await zohoGet(ctx, `/crm/v8/users?type=AllUsers&per_page=200`);
  const users: Rec[] = Array.isArray(r.json?.users) ? r.json.users : [];
  if (r.status >= 400) throw new Error(`Zoho would not list its users (HTTP ${r.status}${r.json?.code ? ` ${r.json.code}` : ""}).`);
  await withTenant(ctx.tenantId, (tx) => storeRecords(tx, ctx.tenantId, "Users", toStore("Users", users)));
  return users.length;
}

async function pullModule(ctx: Ctx, job: PullJob): Promise<{ finished: boolean }> {
  const mod = job.module;
  if (mod === "Users") {
    const n = await pullUsers(ctx);
    await saveJob(ctx.tenantId, mod, { pulled: n, calls: 0, state: "done", finished: true });
    return { finished: true };
  }
  const fields = await fieldsOf(ctx, mod);
  const groups = fieldGroups(fields);
  let cur: PullCursor = { fieldGroup: job.fieldGroup, pageToken: job.pageToken, pageNo: job.pageNo };
  let pulled = job.pulled;
  const since = job.lastFullPullAt ? new Date(job.lastFullPullAt) : null;
  const headers: Record<string, string> = {};
  const ims = ifModifiedSince(since);
  if (ims) headers["If-Modified-Since"] = ims;

  while (Date.now() < ctx.deadline) {
    if (cur.fieldGroup >= groups.length) break;
    const q = new URLSearchParams({ fields: groups[cur.fieldGroup].join(","), per_page: String(PAGE_SIZE) });
    if (cur.pageToken) q.set("page_token", cur.pageToken);
    const callsBefore = ctx.calls;
    let r: { status: number; json: any };
    try {
      r = await zohoGet(ctx, `/crm/v8/${mod}?${q.toString()}`, headers);
    } catch (e) {
      await saveJob(ctx.tenantId, mod, { cur, pulled, calls: ctx.calls - callsBefore, error: e instanceof LimitHit ? e.message : null });
      throw e;
    }
    if (r.status >= 400) {
      const why = `Zoho refused ${mod} (HTTP ${r.status}${r.json?.code ? ` ${r.json.code}` : ""}${r.json?.message ? `: ${String(r.json.message).slice(0, 120)}` : ""}).`;
      await saveJob(ctx.tenantId, mod, { cur, pulled, calls: ctx.calls - callsBefore, state: "paused", error: why });
      throw new Error(why);
    }
    const ans = parseListAnswer(r.status, r.json);
    await withTenant(ctx.tenantId, (tx) => storeRecords(tx, ctx.tenantId, mod, toStore(mod, ans.records)));
    pulled = cur.fieldGroup === 0 ? pulled + ans.records.length : pulled;
    const next = nextCursor(cur, groups.length, ans);
    if (next === "done") {
      await saveJob(ctx.tenantId, mod, { pulled, calls: ctx.calls - callsBefore, state: "done", finished: true });
      return { finished: true };
    }
    cur = next;
    await saveJob(ctx.tenantId, mod, { cur, pulled, calls: ctx.calls - callsBefore });
  }
  return { finished: false };
}

// ── emails (one related-list call per client / lead) ─────────────────────────

/** A Zoho email list entry → the row kept. The body is not fetched (one more call each); the summary is Zoho's own snippet. */
export function emailRecord(parentModule: string, parentId: string, e: Rec): { id: string; data: Rec } | null {
  const id = String(e.message_id ?? e.id ?? "");
  if (!id) return null;
  return { id, data: { ...e, _parentModule: parentModule, _parentId: parentId } };
}

async function pullEmails(ctx: Ctx, job: PullJob): Promise<{ finished: boolean }> {
  let last = job.pageToken ?? "0";
  let done = job.pulled;
  let lastCalls = ctx.calls;
  while (Date.now() < ctx.deadline) {
    // Contacts and leads that have an email address on file, in id order.
    const parents = await withTenant(ctx.tenantId, async (tx) =>
      rowsOf<{ module: string; zoho_id: string }>(await tx.execute(sql`
        SELECT module, zoho_id FROM zoho_records
         WHERE tenant_id = ${ctx.tenantId}::uuid AND module IN ('Contacts', 'Leads')
           AND COALESCE(NULLIF(data->>'Email', ''), '') <> '' AND zoho_id > ${last}
         ORDER BY zoho_id LIMIT 25
      `))
    );
    if (!parents.length) {
      await saveJob(ctx.tenantId, "Emails", { pulled: done, calls: ctx.calls - lastCalls, state: "done", finished: true });
      return { finished: true };
    }
    for (const p of parents) {
      if (Date.now() >= ctx.deadline) break;
      const before = ctx.calls;
      const r = await zohoGet(ctx, `/crm/v8/${p.module}/${p.zoho_id}/Emails?per_page=200`);
      if (r.status >= 400) {
        // A scope the connection lacks stops the phase with the reason; a single record's refusal does not.
        const code = String(r.json?.code ?? "");
        if (/OAUTH_SCOPE_MISMATCH|INVALID_TOKEN|AUTHENTICATION_FAILURE|NO_PERMISSION/i.test(code)) {
          const why = `Zoho would not list emails (${code}): the connection's scopes may not include reading emails.`;
          await saveJob(ctx.tenantId, "Emails", { pulled: done, calls: ctx.calls - before, state: "paused", error: why });
          throw new Error(why);
        }
      }
      const emails: Rec[] = Array.isArray(r.json?.Emails) ? r.json.Emails : Array.isArray(r.json?.data) ? r.json.data : [];
      const rows = emails.map((e) => emailRecord(p.module, p.zoho_id, e)).filter((x): x is NonNullable<typeof x> => !!x);
      if (rows.length) {
        await withTenant(ctx.tenantId, (tx) =>
          storeRecords(
            tx, ctx.tenantId, "Emails",
            rows.map((x) => ({ id: x.id, data: x.data, client: p.module === "Contacts" ? p.zoho_id : null, lead: p.module === "Leads" ? p.zoho_id : null, modified: null }))
          )
        );
      }
      last = p.zoho_id;
      done++;
      await saveJob(ctx.tenantId, "Emails", { cur: { fieldGroup: 0, pageToken: last, pageNo: 0 }, pulled: done, calls: ctx.calls - before });
    }
    lastCalls = ctx.calls;
  }
  return { finished: false };
}

// ── the tick ─────────────────────────────────────────────────────────────────

export type PullTick = { tenantId: string; calls: number; finished: string[]; error?: string };

export async function runPullTick(tenantId: string, budgetMs = 45_000): Promise<PullTick | null> {
  const jobs = await withTenant(tenantId, async (tx) =>
    rowsOf(await tx.execute(sql`SELECT ${JOB_COLUMNS} FROM zoho_pull_jobs WHERE tenant_id = ${tenantId}::uuid AND state = 'running' ORDER BY created_at`)).map(jobOf)
  );
  if (!jobs.length) return null;
  const budgetRow = await withTenant(tenantId, async (tx) =>
    rowsOf(await tx.execute(sql`SELECT daily_limit, calls_day::text AS calls_day, calls_used FROM zoho_attachment_jobs WHERE tenant_id = ${tenantId}::uuid`))[0]
  );
  const limit = budgetRow ? Number(budgetRow.daily_limit) : 20000;
  const used = budgetRow && budgetRow.calls_day === indiaDay() ? Number(budgetRow.calls_used) : 0;
  if (used >= limit) return { tenantId, calls: 0, finished: [], error: "Today's Zoho call budget is used up — the pull carries on tomorrow." };
  const conn = await withTenant(tenantId, (tx) => getZohoConnection(tx, tenantId));
  if (!conn) {
    await withTenant(tenantId, (tx) => tx.execute(sql`UPDATE zoho_pull_jobs SET state = 'paused', last_error = 'Zoho is not connected', updated_at = now() WHERE tenant_id = ${tenantId}::uuid AND state = 'running'`));
    return { tenantId, calls: 0, finished: [], error: "not connected" };
  }
  const ctx: Ctx = { tenantId, conn, calls: 0, budget: limit - used, deadline: Date.now() + budgetMs };
  const finished: string[] = [];
  let error: string | undefined;
  try {
    for (const job of jobs) {
      if (Date.now() >= ctx.deadline) break;
      try {
        const r = job.module === "Emails" ? await pullEmails(ctx, job) : await pullModule(ctx, job);
        if (r.finished) finished.push(job.module);
      } catch (e) {
        if (e instanceof LimitHit) throw e;
        // One module's trouble (paused with its reason) never stops the others.
        error = e instanceof Error ? e.message.slice(0, 300) : "The pull stopped on an error";
      }
    }
  } catch (e) {
    if (e instanceof LimitHit) {
      error = e.message;
      if (e.byZoho) ctx.calls = Math.max(ctx.calls, limit - used);
    } else error = e instanceof Error ? e.message.slice(0, 300) : "The pull stopped on an error";
  }
  await chargeCalls(tenantId, ctx.calls, error ?? null);
  return { tenantId, calls: ctx.calls, finished, error };
}

/** Every firm whose pull is running, one tick each. */
export async function runZohoPullOnce(): Promise<PullTick[]> {
  const tenants = await withSystem(async (tx) =>
    rowsOf(await tx.execute(sql`SELECT DISTINCT tenant_id FROM zoho_pull_jobs WHERE state = 'running'`)).map((r) => String(r.tenant_id))
  );
  const out: PullTick[] = [];
  for (const t of tenants) {
    const r = await runPullTick(t);
    if (r) out.push(r);
  }
  return out;
}
