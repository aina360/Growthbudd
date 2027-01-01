/**
 * Copies a firm's Zoho CRM attachments into Aina in the background
 * (We Care Freedom Wealth, 2026-12-17). Read-only on Zoho.
 *
 * Each tick (workers/zoho-attachments.ts, every 15 s, ~45 s of work):
 *  1. CATALOGUE — page through Zoho's Attachments (COQL, by id) and record a
 *     `zoho_attachments` row for each file. Re-running later picks up new ones.
 *  2. FIND — work out which Zoho module each parent record is in, then where
 *     the file belongs in Aina (core.ts says the rules).
 *  3. COPY — download the file through the firm's own Zoho connection, store it,
 *     and add it to the client's / lead's Documents or the task's Attachments.
 *
 * Zoho caps API calls a day, so the job counts its calls and stops at the
 * firm's daily budget (default 20,000), carrying on the next India day.
 */

import { sql } from "drizzle-orm";
import { withSystem, withTenant, type Tx } from "@/db/client";
import { complianceDocuments, taskAttachments, zohoAttachments } from "@/db/schema";
import { getZohoConnection, type ZohoConnection } from "@/lib/integrations/zoho/credentials";
import { accessTokenFor } from "@/lib/integrations/zoho/client";
import { apiDomain } from "@/lib/integrations/zoho/datacenters";
import { putObject } from "@/lib/storage/s3";
import {
  CANDIDATE_MODULES,
  COQL_IN_MAX,
  MAX_FILE_BYTES,
  TASK_MODULES,
  chunk,
  contentTypeFor,
  fieldUploadFileId,
  indiaDay,
  isLimitError,
  lookupIds,
  moduleLabel,
  recordLabel,
  safeFileName,
} from "./core";

export const ZOHO_FILE_TAG = "zoho_import";

class LimitHit extends Error {
  constructor(message: string, readonly byZoho: boolean) {
    super(message);
  }
}

type Ctx = { tenantId: string; conn: ZohoConnection; calls: number; budget: number; deadline: number };
type ZohoAnswer = { status: number; json?: any; bytes?: Buffer; contentType?: string };

/** Typed rows of a raw query. */
type Rec = Record<string, any>;
function rowsOf<T = Rec>(r: { rows: unknown[] }): T[] {
  return r.rows as T[];
}

const arr = (ids: string[]) => `{${ids.join(",")}}`;
const digits = (v: unknown) => (typeof v === "string" && /^\d+$/.test(v) ? v : typeof v === "number" ? String(v) : null);

async function zoho(ctx: Ctx, path: string, body?: unknown): Promise<ZohoAnswer> {
  if (ctx.calls >= ctx.budget) throw new LimitHit("Today's Zoho call budget is used up — the copy carries on tomorrow.", false);
  ctx.calls++;
  const token = await accessTokenFor(ctx.conn);
  const res = await fetch(`${apiDomain(ctx.conn.dataCenter)}/crm/v8${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Zoho-oauthtoken ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120_000),
  });
  if (res.status === 204) return { status: 204, json: {} };
  const ct = res.headers.get("content-type") ?? "";
  if (ct.includes("json") || res.status === 429) {
    const json = await res.json().catch(() => ({}));
    if (isLimitError(res.status, json)) throw new LimitHit("Zoho's daily API limit is reached — the copy carries on tomorrow.", true);
    return { status: res.status, json };
  }
  return { status: res.status, bytes: Buffer.from(await res.arrayBuffer()), contentType: ct };
}

async function coql(ctx: Ctx, query: string): Promise<{ rows: any[]; more: boolean; error?: string }> {
  const r = await zoho(ctx, "/coql", { select_query: query });
  if (r.status >= 400) return { rows: [], more: false, error: String(r.json?.code ?? r.json?.message ?? r.status) };
  return { rows: Array.isArray(r.json?.data) ? r.json.data : [], more: !!r.json?.info?.more_records };
}

// ── job row ──────────────────────────────────────────────────────────────────

export type AttachmentJob = {
  state: "idle" | "preview" | "running" | "paused" | "done";
  dailyLimit: number;
  callsDay: string | null;
  callsUsed: number;
  catalogueCursor: string | null;
  cataloguedAt: string | null;
  lastError: string | null;
  lastRunAt: string | null;
};

async function loadJob(tx: Tx, tenantId: string): Promise<AttachmentJob | null> {
  const r = rowsOf(await tx.execute(sql`
    SELECT state, daily_limit, calls_day::text AS calls_day, calls_used, catalogue_cursor,
           catalogued_at::text AS catalogued_at, last_error, last_run_at::text AS last_run_at
      FROM zoho_attachment_jobs WHERE tenant_id = ${tenantId}::uuid
  `))[0];
  if (!r) return null;
  return {
    state: r.state,
    dailyLimit: Number(r.daily_limit),
    callsDay: r.calls_day,
    callsUsed: Number(r.calls_used),
    catalogueCursor: r.catalogue_cursor,
    cataloguedAt: r.catalogued_at,
    lastError: r.last_error,
    lastRunAt: r.last_run_at,
  };
}

export type AttachmentStatus = {
  job: AttachmentJob | null;
  callsToday: number;
  total: number;
  done: number;
  waiting: number;
  /** Placed in Aina, waiting to be copied. */
  ready: number;
  skipped: number;
  failed: number;
  bytesDone: number;
  byTarget: Array<{ target: string; files: number; ready: number }>;
  reasons: Array<{ status: string; reason: string; files: number }>;
};

export async function attachmentStatus(tenantId: string): Promise<AttachmentStatus> {
  return withTenant(tenantId, async (tx) => {
    const job = await loadJob(tx, tenantId);
    const c = rowsOf(await tx.execute(sql`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE status = 'done')::int AS done,
             count(*) FILTER (WHERE status = 'pending')::int AS waiting,
             count(*) FILTER (WHERE status = 'pending' AND target_id IS NOT NULL)::int AS ready,
             count(*) FILTER (WHERE status = 'skipped')::int AS skipped,
             count(*) FILTER (WHERE status = 'failed')::int AS failed,
             COALESCE(sum(size_bytes) FILTER (WHERE status = 'done'), 0)::bigint AS bytes_done
        FROM zoho_attachments WHERE tenant_id = ${tenantId}::uuid
    `))[0];
    const byTarget = rowsOf(await tx.execute(sql`
      SELECT target_type AS target, count(*) FILTER (WHERE status = 'done')::int AS files,
             count(*) FILTER (WHERE status = 'pending')::int AS ready
        FROM zoho_attachments
       WHERE tenant_id = ${tenantId}::uuid AND target_id IS NOT NULL AND status IN ('done', 'pending') GROUP BY 1 ORDER BY 2 DESC, 3 DESC
    `));
    const reasons = rowsOf(await tx.execute(sql`
      SELECT status, COALESCE(reason, '') AS reason, count(*)::int AS files FROM zoho_attachments
       WHERE tenant_id = ${tenantId}::uuid AND status IN ('skipped', 'failed') GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 12
    `));
    const today = indiaDay();
    return {
      job,
      callsToday: job && job.callsDay === today ? job.callsUsed : 0,
      total: c.total,
      done: c.done,
      waiting: c.waiting,
      ready: c.ready,
      skipped: c.skipped,
      failed: c.failed,
      bytesDone: Number(c.bytes_done),
      byTarget: byTarget.map((r) => ({ target: r.target, files: r.files, ready: r.ready })),
      reasons: reasons.map((r) => ({ status: r.status, reason: r.reason, files: r.files })),
    };
  });
}

/** Start / pause / look for new files. `rescan` re-opens the catalogue from where it stopped. */
export async function setAttachmentJob(
  tenantId: string,
  userId: string,
  action: "preview" | "start" | "pause" | "rescan" | "retry",
  dailyLimit?: number
): Promise<void> {
  await withTenant(tenantId, async (tx) => {
    // Looking for new files before anything was copied stays a preview.
    const current = action === "rescan" ? (await loadJob(tx, tenantId))?.state ?? "idle" : null;
    const state =
      action === "pause" ? "paused"
      : action === "preview" || (current && ["idle", "preview"].includes(current)) ? "preview"
      : "running";
    const limit = dailyLimit && dailyLimit >= 1000 && dailyLimit <= 200_000 ? Math.round(dailyLimit) : null;
    await tx.execute(sql`
      INSERT INTO zoho_attachment_jobs (tenant_id, state, started_by, daily_limit)
      VALUES (${tenantId}::uuid, ${state}, ${userId}::uuid, ${limit ?? 20000})
      ON CONFLICT (tenant_id) DO UPDATE SET
        state = ${state},
        started_by = ${userId}::uuid,
        daily_limit = COALESCE(${limit}::int, zoho_attachment_jobs.daily_limit),
        catalogued_at = CASE WHEN ${action === "rescan"}::boolean THEN NULL ELSE zoho_attachment_jobs.catalogued_at END,
        last_error = NULL,
        updated_at = now()
    `);
    if (action === "rescan") await reopenInsurance(tx, tenantId);
    if (action === "retry") {
      await tx.execute(sql`
        UPDATE zoho_attachments SET status = 'pending', attempts = 0, reason = NULL, updated_at = now()
         WHERE tenant_id = ${tenantId}::uuid AND status = 'failed'
      `);
    }
  });
}

// ── 1. catalogue ─────────────────────────────────────────────────────────────

async function catalogue(ctx: Ctx, job: AttachmentJob): Promise<boolean> {
  let cursor = digits(job.catalogueCursor) ?? "0";
  while (Date.now() < ctx.deadline) {
    const { rows, more, error } = await coql(
      ctx,
      `select id, File_Name, Parent_Id, Size, Created_Time, Owner from Attachments where id > ${cursor} order by id asc limit 0, 2000`
    );
    if (error) throw new Error(`Zoho would not list its attachments (${error}).`);
    const values = rows
      .map((r) => {
        const zohoId = digits(r.id);
        const parent = digits(r.Parent_Id?.id);
        if (!zohoId || !parent) return null;
        const size = Number(r.Size);
        return {
          tenantId: ctx.tenantId,
          zohoId,
          parentZohoId: parent,
          fileName: String(r.File_Name ?? "attachment").slice(0, 300),
          sizeBytes: Number.isFinite(size) ? size : null,
          zohoCreatedAt: r.Created_Time ? new Date(r.Created_Time) : null,
          zohoOwner: r.Owner?.name ? String(r.Owner.name).slice(0, 120) : null,
        };
      })
      .filter((v): v is NonNullable<typeof v> => !!v);
    const last = digits(rows[rows.length - 1]?.id);
    await withTenant(ctx.tenantId, async (tx) => {
      for (const part of chunk(values, 500)) {
        await tx.insert(zohoAttachments).values(part).onConflictDoNothing();
      }
      if (last) cursor = last;
      await tx.execute(sql`
        UPDATE zoho_attachment_jobs
           SET catalogue_cursor = ${cursor}, catalogued_at = ${more ? null : new Date().toISOString()}::timestamptz, updated_at = now()
         WHERE tenant_id = ${ctx.tenantId}::uuid
      `);
    });
    if (!more || !rows.length) return true;
  }
  return false;
}

// ── 2. find where each file belongs ─────────────────────────────────────────

type Placement = { module: string; targetType?: "investor" | "lead" | "task"; targetId?: string; label?: string; skip?: string };

async function ainaByZohoId(tx: Tx, tenantId: string, ids: string[]) {
  const clients = new Map<string, string>();
  const leads = new Map<string, string>();
  if (!ids.length) return { clients, leads };
  for (const r of rowsOf(await tx.execute(sql`
    SELECT id, custom_fields->>'cf_zoho_record_id' AS z FROM investors
     WHERE tenant_id = ${tenantId}::uuid AND merged_into_id IS NULL
       AND custom_fields->>'cf_zoho_record_id' = ANY(${arr(ids)}::text[])
     ORDER BY (deleted_at IS NULL) ASC
  `))) clients.set(r.z, r.id); // a live record wins over a trashed one (read last)
  for (const r of rowsOf(await tx.execute(sql`
    SELECT id, custom_fields->>'cf_zoho_record_id' AS z FROM leads
     WHERE tenant_id = ${tenantId}::uuid AND custom_fields->>'cf_zoho_record_id' = ANY(${arr(ids)}::text[])
  `))) leads.set(r.z, r.id);
  return { clients, leads };
}

/** Zoho's insurance records, which Aina keeps as policies and claims that name the record they came from. */
const INSURANCE_MODULES = ["Insurance", "WCA_Insurance", "WCFW_Claim", "Personal_Claim"];

/** Whose a Zoho insurance record is when Zoho itself does not say: the client its policy or claim stands under here. */
export async function clientOfImported(tx: Tx, tenantId: string, zohoId: string): Promise<string | null> {
  const like = `%#${zohoId}%`;
  const found = rowsOf(await tx.execute(sql`
    SELECT i.id FROM investors i WHERE i.tenant_id = ${tenantId}::uuid AND i.merged_into_id IS NULL AND i.id IN (
      SELECT investor_id FROM insurance_policies WHERE tenant_id = ${tenantId}::uuid AND remarks LIKE ${like}
      UNION SELECT investor_id FROM insurance_claims WHERE tenant_id = ${tenantId}::uuid AND comments LIKE ${like}) LIMIT 2
  `));
  return found.length === 1 ? String(found[0].id) : null;
}

/** Files left behind because their policy or claim was not in Aina yet, and now is: they are looked at again. */
export async function reopenInsurance(tx: Tx, tenantId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE zoho_attachments a SET status = 'pending', attempts = 0, reason = NULL, updated_at = now()
     WHERE a.tenant_id = ${tenantId}::uuid AND a.status = 'skipped' AND a.target_id IS NULL AND a.reason LIKE '% with no client in Aina'
       AND a.parent_module IN (${sql.join(INSURANCE_MODULES.map((m) => sql`${m}`), sql`, `)})
  `);
}

async function savePlacement(tenantId: string, parent: string, p: Placement): Promise<void> {
  await withTenant(tenantId, async (tx) => {
    await tx.execute(sql`
      UPDATE zoho_attachments
         SET parent_module = ${p.module},
             target_type = ${p.targetType ?? null},
             target_id = ${p.targetId ?? null}::uuid,
             label = ${p.label ?? null},
             status = COALESCE(${p.skip ? "skipped" : null}::text, status),
             reason = COALESCE(${p.skip ?? null}::text, reason),
             updated_at = now()
       WHERE tenant_id = ${tenantId}::uuid AND parent_zoho_id = ${parent} AND status = 'pending'
    `);
  });
}

/** Modules a firm's Zoho refused to query, remembered for the life of the worker. */
const unreadableModules = new Map<string, Set<string>>();

/** Which Zoho module holds each parent (COQL `id in (…)`, module by module). */
async function findModules(ctx: Ctx): Promise<void> {
  while (Date.now() < ctx.deadline) {
    const parents = await withTenant(ctx.tenantId, async (tx) =>
      (rowsOf(await tx.execute(sql`
        SELECT DISTINCT parent_zoho_id AS p FROM zoho_attachments
         WHERE tenant_id = ${ctx.tenantId}::uuid AND status = 'pending' AND parent_module IS NULL
         LIMIT 250
      `))).map((r) => String(r.p))
    );
    if (!parents.length) return;

    // A Contact or Lead Aina already holds needs no Zoho call.
    const known = await withTenant(ctx.tenantId, (tx) => ainaByZohoId(tx, ctx.tenantId, parents));
    let left: string[] = [];
    for (const p of parents) {
      const c = known.clients.get(p);
      const l = known.leads.get(p);
      if (c) await savePlacement(ctx.tenantId, p, { module: "Contacts", targetType: "investor", targetId: c, label: "Client" });
      else if (l) await savePlacement(ctx.tenantId, p, { module: "Leads", targetType: "lead", targetId: l, label: "Lead" });
      else left.push(p);
    }

    const unusable = unreadableModules.get(ctx.tenantId) ?? new Set<string>();
    unreadableModules.set(ctx.tenantId, unusable);
    for (const mod of CANDIDATE_MODULES) {
      if (!left.length) break;
      if (unusable.has(mod)) continue;
      const found = new Set<string>();
      for (const part of chunk(left, COQL_IN_MAX)) {
        const r = await coql(ctx, `select id from ${mod} where id in (${part.join(",")}) limit 0, ${COQL_IN_MAX}`);
        if (r.error) { unusable.add(mod); break; } // this firm has no such module, or COQL cannot read it
        for (const row of r.rows) {
          const id = digits(row.id);
          if (id) found.add(id);
        }
      }
      for (const p of found) {
        await withTenant(ctx.tenantId, (tx) =>
          tx.execute(sql`
            UPDATE zoho_attachments SET parent_module = ${mod}, updated_at = now()
             WHERE tenant_id = ${ctx.tenantId}::uuid AND parent_zoho_id = ${p} AND status = 'pending' AND parent_module IS NULL
          `)
        );
      }
      left = left.filter((p) => !found.has(p));
    }
    for (const p of left) {
      await savePlacement(ctx.tenantId, p, { module: "?", skip: "Zoho record type Aina cannot read (an email, note or deleted record)" });
    }
  }
}

/** For parents whose module is known but not yet their Aina home. */
async function placeParents(ctx: Ctx): Promise<void> {
  while (Date.now() < ctx.deadline) {
    const parents = await withTenant(ctx.tenantId, async (tx) =>
      rowsOf<{ p: string; m: string }>(await tx.execute(sql`
        SELECT DISTINCT parent_zoho_id AS p, parent_module AS m FROM zoho_attachments
         WHERE tenant_id = ${ctx.tenantId}::uuid AND status = 'pending'
           AND parent_module IS NOT NULL AND parent_module <> '?' AND target_id IS NULL
         LIMIT 40
      `))
    );
    if (!parents.length) return;
    const taskOf = new Map<string, string>();
    const taskParents = parents.filter((x) => TASK_MODULES.has(x.m)).map((x) => x.p);
    if (taskParents.length) {
      await withTenant(ctx.tenantId, async (tx) => {
        for (const r of rowsOf(await tx.execute(sql`
          SELECT id, meta->>'zohoId' AS z FROM tasks
           WHERE tenant_id = ${ctx.tenantId}::uuid AND deleted_at IS NULL AND meta->>'zohoId' = ANY(${arr(taskParents)}::text[])
        `))) taskOf.set(r.z, r.id);
      });
    }
    for (const { p, m } of parents) {
      if (Date.now() >= ctx.deadline) return;
      if (m === "Contacts") { await savePlacement(ctx.tenantId, p, { module: m, skip: "Client not in Aina" }); continue; }
      if (m === "Leads") { await savePlacement(ctx.tenantId, p, { module: m, skip: "Lead not in Aina" }); continue; }
      const task = taskOf.get(p);
      if (task) { await savePlacement(ctx.tenantId, p, { module: m, targetType: "task", targetId: task, label: moduleLabel(m) }); continue; }
      const r = await zoho(ctx, `/${m}/${p}`);
      const rec = Array.isArray(r.json?.data) ? r.json.data[0] : null;
      if (!rec) { await savePlacement(ctx.tenantId, p, { module: m, skip: "Zoho record is gone" }); continue; }
      const ids = lookupIds(rec);
      const known = await withTenant(ctx.tenantId, (tx) => ainaByZohoId(tx, ctx.tenantId, ids));
      const client = ids.map((i) => known.clients.get(i)).find(Boolean);
      const lead = ids.map((i) => known.leads.get(i)).find(Boolean);
      const imported = !client && !lead && INSURANCE_MODULES.includes(m) ? await withTenant(ctx.tenantId, (tx) => clientOfImported(tx, ctx.tenantId, p)) : null;
      const label = recordLabel(m, rec);
      if (client || imported) await savePlacement(ctx.tenantId, p, { module: m, targetType: "investor", targetId: client ?? imported!, label });
      else if (lead) await savePlacement(ctx.tenantId, p, { module: m, targetType: "lead", targetId: lead, label });
      else await savePlacement(ctx.tenantId, p, { module: m, skip: `${moduleLabel(m)} with no client in Aina` });
    }
  }
}

// ── 3. copy ──────────────────────────────────────────────────────────────────

type Row = {
  id: string; zoho_id: string; parent_zoho_id: string; parent_module: string; file_name: string;
  size_bytes: string | null; zoho_created_at: string | null; target_type: "investor" | "lead" | "task";
  target_id: string; label: string | null; attempts: number;
};

async function download(ctx: Ctx, row: Row): Promise<{ bytes: Buffer; contentType: string } | { error: string }> {
  const a = await zoho(ctx, `/${row.parent_module}/${row.parent_zoho_id}/Attachments/${row.zoho_id}`);
  if (a.bytes && a.status < 300) return { bytes: a.bytes, contentType: contentTypeFor(row.file_name, a.contentType) };
  // A file in an upload field (Insurance → Policy_Upload) is served by /files.
  const r = await zoho(ctx, `/${row.parent_module}/${row.parent_zoho_id}`);
  const rec = Array.isArray(r.json?.data) ? r.json.data[0] : null;
  const fileId = rec ? fieldUploadFileId(rec, row.zoho_id) : null;
  if (fileId) {
    const f = await zoho(ctx, `/files?id=${encodeURIComponent(fileId)}`);
    if (f.bytes && f.status < 300) return { bytes: f.bytes, contentType: contentTypeFor(row.file_name, f.contentType) };
    return { error: `Zoho would not send the file (${f.json?.code ?? f.status})` };
  }
  return { error: `Zoho would not send the file (${a.json?.code ?? a.json?.message ?? a.status})` };
}

async function copyOne(ctx: Ctx, row: Row): Promise<void> {
  const size = row.size_bytes != null ? Number(row.size_bytes) : null;
  const mark = (status: string, reason: string | null, extra = sql``) =>
    withTenant(ctx.tenantId, (tx) =>
      tx.execute(sql`
        UPDATE zoho_attachments SET status = ${status}, reason = ${reason}, updated_at = now() ${extra}
         WHERE id = ${row.id}::uuid AND tenant_id = ${ctx.tenantId}::uuid
      `)
    );

  // The same file twice on one record (an upload field and an attachment, or
  // a workflow's copy) is copied once.
  const twin = await withTenant(ctx.tenantId, async (tx) =>
    rowsOf(await tx.execute(sql`
      SELECT 1 FROM zoho_attachments
       WHERE tenant_id = ${ctx.tenantId}::uuid AND status = 'done' AND id <> ${row.id}::uuid
         AND target_type = ${row.target_type} AND target_id = ${row.target_id}::uuid
         AND lower(file_name) = lower(${row.file_name}) AND size_bytes IS NOT DISTINCT FROM ${size}::bigint
       LIMIT 1
    `)).length > 0
  );
  if (twin) return void (await mark("skipped", "Same file already copied to this record"));
  if (size != null && size > MAX_FILE_BYTES) return void (await mark("skipped", "Larger than 50 MB"));

  let got: Awaited<ReturnType<typeof download>>;
  try {
    got = await download(ctx, row);
  } catch (e) {
    if (e instanceof LimitHit) throw e;
    got = { error: e instanceof Error ? e.message.slice(0, 200) : "Download failed" };
  }
  if ("error" in got) {
    const final = row.attempts + 1 >= 3;
    await mark(final ? "failed" : "pending", got.error, sql`, attempts = attempts + 1`);
    return;
  }
  if (got.bytes.length > MAX_FILE_BYTES) return void (await mark("skipped", "Larger than 50 MB"));

  const name = safeFileName(row.file_name);
  const key = `tenants/${ctx.tenantId}/zoho-files/${row.target_type}/${row.target_id}/${row.zoho_id}-${name}`;
  await putObject(key, got.bytes, got.contentType);
  const when = row.zoho_created_at ? new Date(row.zoho_created_at) : new Date();
  await withTenant(ctx.tenantId, async (tx) => {
    if (row.target_type === "task") {
      await tx.insert(taskAttachments).values({
        tenantId: ctx.tenantId,
        taskId: row.target_id,
        fileName: name,
        contentType: got.contentType,
        sizeBytes: got.bytes.length,
        storageKey: key,
        createdAt: when,
      });
    } else {
      await tx.insert(complianceDocuments).values({
        tenantId: ctx.tenantId,
        category: "other",
        name: row.file_name.slice(0, 300),
        description: `From Zoho · ${row.label ?? moduleLabel(row.parent_module)}`.slice(0, 500),
        storageKey: key,
        mimeType: got.contentType,
        sizeBytes: String(got.bytes.length),
        relatedEntityType: row.target_type,
        relatedEntityId: row.target_id,
        tags: [ZOHO_FILE_TAG, row.target_type === "investor" ? "client" : "lead"],
        createdAt: when,
        updatedAt: when,
      });
    }
    await tx.execute(sql`
      UPDATE zoho_attachments SET status = 'done', reason = NULL, storage_key = ${key}, updated_at = now()
       WHERE id = ${row.id}::uuid AND tenant_id = ${ctx.tenantId}::uuid
    `);
  });
}

async function copyFiles(ctx: Ctx): Promise<void> {
  while (Date.now() < ctx.deadline) {
    const rows = await withTenant(ctx.tenantId, async (tx) =>
      rowsOf<Row>(await tx.execute(sql`
        SELECT id, zoho_id, parent_zoho_id, parent_module, file_name, size_bytes::text AS size_bytes,
               zoho_created_at::text AS zoho_created_at, target_type, target_id, label, attempts
          FROM zoho_attachments
         WHERE tenant_id = ${ctx.tenantId}::uuid AND status = 'pending' AND target_id IS NOT NULL
         ORDER BY target_id, zoho_id
         LIMIT 20
      `))
    );
    if (!rows.length) return;
    // A Zoho download takes seconds, so several run at once. Two copies of
    // one file on one record never share a round: the second waits, and the
    // twin check then skips it.
    const round: Row[] = [];
    const keys = new Set<string>();
    for (const row of rows) {
      const key = `${row.target_id}|${row.file_name.toLowerCase()}|${row.size_bytes ?? ""}`;
      if (keys.has(key)) continue;
      keys.add(key);
      round.push(row);
    }
    for (const group of chunk(round, COPY_PARALLEL)) {
      if (Date.now() >= ctx.deadline) return;
      const results = await Promise.allSettled(group.map((row) => copyOne(ctx, row)));
      const limit = results.find((r) => r.status === "rejected" && r.reason instanceof LimitHit);
      if (limit) throw (limit as PromiseRejectedResult).reason;
      for (const [i, r] of results.entries()) {
        if (r.status === "rejected") await recordCopyError(ctx, group[i], r.reason);
      }
    }
  }
}

/** Files downloaded at once. Zoho allows more concurrent calls than this. */
const COPY_PARALLEL = 4;

/** A storage or database error on one file must not stop the rest, nor retry it for ever. */
async function recordCopyError(ctx: Ctx, row: Row, err: unknown): Promise<void> {
  const reason = (err instanceof Error ? err.message : "Copy failed").slice(0, 200);
  await withTenant(ctx.tenantId, (tx) =>
    tx.execute(sql`
      UPDATE zoho_attachments
         SET attempts = attempts + 1,
             status = CASE WHEN attempts + 1 >= 3 THEN 'failed' ELSE status END,
             reason = ${reason}, updated_at = now()
       WHERE id = ${row.id}::uuid AND tenant_id = ${ctx.tenantId}::uuid AND status = 'pending'
    `)
  );
}

// ── the tick ─────────────────────────────────────────────────────────────────

export type TickResult = { tenantId: string; calls: number; finished: boolean; error?: string };

export async function runAttachmentTick(tenantId: string, budgetMs = 45_000): Promise<TickResult | null> {
  const job = await withTenant(tenantId, (tx) => loadJob(tx, tenantId));
  if (!job || (job.state !== "running" && job.state !== "preview")) return null;
  const preview = job.state === "preview";
  const today = indiaDay();
  const usedToday = job.callsDay === today ? job.callsUsed : 0;
  const save = async (calls: number, lastError: string | null, finished: boolean) =>
    withTenant(tenantId, (tx) =>
      tx.execute(sql`
        UPDATE zoho_attachment_jobs
           SET calls_day = ${today}::date, calls_used = ${calls}, last_error = ${lastError},
               last_run_at = now(), state = CASE WHEN ${finished}::boolean THEN ${preview ? "idle" : "done"} ELSE state END, updated_at = now()
         WHERE tenant_id = ${tenantId}::uuid
      `)
    );
  if (usedToday >= job.dailyLimit) {
    await save(usedToday, "Today's Zoho call budget is used up — the copy carries on tomorrow.", false);
    return { tenantId, calls: 0, finished: false };
  }
  const conn = await withTenant(tenantId, (tx) => getZohoConnection(tx, tenantId));
  if (!conn) {
    await withTenant(tenantId, (tx) =>
      tx.execute(sql`UPDATE zoho_attachment_jobs SET state = 'paused', last_error = 'Zoho is not connected', updated_at = now() WHERE tenant_id = ${tenantId}::uuid`)
    );
    return { tenantId, calls: 0, finished: false, error: "not connected" };
  }

  const ctx: Ctx = { tenantId, conn, calls: 0, budget: job.dailyLimit - usedToday, deadline: Date.now() + budgetMs };
  let lastError: string | null = null;
  let finished = false;
  try {
    const catalogued = job.cataloguedAt ? true : await catalogue(ctx, job);
    await findModules(ctx);
    await placeParents(ctx);
    // A preview finds where every file goes and copies nothing.
    if (!preview) await copyFiles(ctx);
    if (catalogued && Date.now() < ctx.deadline) {
      const waiting = await withTenant(tenantId, async (tx) =>
        Number(rowsOf(await tx.execute(sql`
          SELECT count(*)::int AS n FROM zoho_attachments
           WHERE tenant_id = ${tenantId}::uuid AND status = 'pending' AND (${!preview}::boolean OR target_id IS NULL)
        `))[0].n)
      );
      finished = waiting === 0;
    }
  } catch (e) {
    if (e instanceof LimitHit) {
      lastError = e.message;
      if (e.byZoho) ctx.calls = Math.max(ctx.calls, job.dailyLimit - usedToday); // stop for today
    } else {
      lastError = e instanceof Error ? e.message.slice(0, 300) : "The copy stopped on an error";
    }
  }
  await save(usedToday + ctx.calls, lastError, finished);
  return { tenantId, calls: ctx.calls, finished, error: lastError ?? undefined };
}

/** Every firm whose copy is running, one tick each. */
export async function runZohoAttachmentsOnce(): Promise<TickResult[]> {
  const tenants = await withSystem(async (tx) =>
    rowsOf(await tx.execute(sql`SELECT tenant_id FROM zoho_attachment_jobs WHERE state IN ('running', 'preview')`)).map((r) => String(r.tenant_id))
  );
  const out: TickResult[] = [];
  for (const t of tenants) {
    const r = await runAttachmentTick(t);
    if (r) out.push(r);
  }
  return out;
}
