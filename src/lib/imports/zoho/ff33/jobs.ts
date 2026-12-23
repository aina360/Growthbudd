/**
 * Background preview / load jobs (2026-12-23). The route only QUEUES; the zoho worker runs the job
 * with `loadFf33` (the same code a synchronous call used) and keeps its progress and final result — or
 * the error it stopped on — in `zoho_load_jobs`, which the screen polls. Rows written by a load keep
 * their per-row savepoints and Zoho ids exactly as before, so a job that is run again adds only what
 * is new; a preview is the whole work rolled back.
 */

import { sql } from "drizzle-orm";
import { withSystem, withTenant } from "@/db/client";
import { recordAudit } from "@/lib/audit";
import type { ImportActor } from "../run-contacts";
import { HEARTBEAT_MS, INTERRUPTED_MESSAGE, STALE_AFTER_MS, failureMessage, trimResult } from "./jobs-core";
import { loadFf33, type Ff33LoadModule, type Ff33Result } from "./run";

type Row = Record<string, unknown>;
const rowsOf = <T = Row>(r: unknown): T[] => ((r as { rows?: T[] }).rows ?? []) as T[];

export type LoadJob = {
  id: string;
  module: string;
  dryRun: boolean;
  unmatchedToMe: boolean;
  state: "queued" | "running" | "done" | "failed";
  stage: string | null;
  error: string | null;
  result: (Ff33Result & { truncated?: string[] }) | null;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

const COLUMNS = sql`id, module, dry_run, unmatched_to_me, state, stage, error, result,
  queued_at::text AS queued_at, started_at::text AS started_at, finished_at::text AS finished_at`;

const jobOf = (r: Row): LoadJob => ({
  id: String(r.id),
  module: String(r.module),
  dryRun: r.dry_run === true,
  unmatchedToMe: r.unmatched_to_me === true,
  state: String(r.state) as LoadJob["state"],
  stage: (r.stage as string | null) ?? null,
  error: (r.error as string | null) ?? null,
  result: (r.result as LoadJob["result"]) ?? null,
  queuedAt: String(r.queued_at),
  startedAt: (r.started_at as string | null) ?? null,
  finishedAt: (r.finished_at as string | null) ?? null,
});

/** Queue a preview / load. One job at a time per firm: while one is queued or running, that job is returned instead. */
export async function enqueueLoad(
  actor: ImportActor,
  module: Ff33LoadModule,
  opts: { dryRun: boolean; unmatchedToMe: boolean },
): Promise<{ job: LoadJob; alreadyActive: boolean }> {
  return withTenant(actor.tenantId, async (tx) => {
    // Serialises two clicks: the second finds the first.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`zoho-load:${actor.tenantId}`}))`);
    const active = rowsOf(await tx.execute(sql`
      SELECT ${COLUMNS} FROM zoho_load_jobs
       WHERE tenant_id = ${actor.tenantId}::uuid AND state IN ('queued', 'running') ORDER BY created_at LIMIT 1
    `))[0];
    if (active) return { job: jobOf(active), alreadyActive: true };
    const inserted = rowsOf(await tx.execute(sql`
      INSERT INTO zoho_load_jobs (tenant_id, module, dry_run, unmatched_to_me, requested_by, actor_branch_id, actor_roles)
      VALUES (${actor.tenantId}::uuid, ${module}, ${opts.dryRun}, ${opts.unmatchedToMe}, ${actor.userId}::uuid, ${actor.branchId}::uuid,
              ${`{${actor.roles.map((r) => `"${r.replace(/"/g, "")}"`).join(",")}}`}::text[])
      RETURNING ${COLUMNS}
    `))[0];
    await recordAudit(tx, {
      tenantId: actor.tenantId, actorUserId: actor.userId, action: `zoho_ff33.${opts.dryRun ? "preview" : "load"}_queued`,
      entityType: "zoho_import", entityId: actor.tenantId, meta: { module, unmatchedToMe: opts.unmatchedToMe },
    });
    return { job: jobOf(inserted), alreadyActive: false };
  });
}

/** What the screen shows: any job still active, and the latest job of each (module, preview / load). */
export async function listLoadJobs(tenantId: string): Promise<LoadJob[]> {
  return withTenant(tenantId, async (tx) =>
    rowsOf(await tx.execute(sql`
      SELECT ${COLUMNS} FROM (
        SELECT *, row_number() OVER (PARTITION BY module, dry_run ORDER BY created_at DESC) AS rn
          FROM zoho_load_jobs WHERE tenant_id = ${tenantId}::uuid
      ) j
       WHERE rn = 1 OR state IN ('queued', 'running')
       ORDER BY created_at DESC
    `)).map(jobOf)
  );
}

type Claimed = { id: string; tenantId: string; module: Ff33LoadModule; dryRun: boolean; unmatchedToMe: boolean; userId: string | null; branchId: string | null; roles: string[] };

/** Fail the jobs whose worker went away, then take the oldest queued job (several workers never take the same one). */
async function claim(): Promise<Claimed | null> {
  return withSystem(async (tx) => {
    await tx.execute(sql`
      UPDATE zoho_load_jobs SET state = 'failed', error = ${INTERRUPTED_MESSAGE}, finished_at = now(), updated_at = now()
       WHERE state = 'running' AND COALESCE(heartbeat_at, started_at) < now() - (${STALE_AFTER_MS}::int * interval '1 millisecond')
    `);
    const r = rowsOf(await tx.execute(sql`
      UPDATE zoho_load_jobs SET state = 'running', started_at = now(), heartbeat_at = now(), stage = 'Starting', updated_at = now()
       WHERE id = (SELECT id FROM zoho_load_jobs WHERE state = 'queued' ORDER BY queued_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id, tenant_id, module, dry_run, unmatched_to_me, requested_by, actor_branch_id, actor_roles
    `))[0];
    if (!r) return null;
    return {
      id: String(r.id), tenantId: String(r.tenant_id), module: String(r.module) as Ff33LoadModule, dryRun: r.dry_run === true,
      unmatchedToMe: r.unmatched_to_me === true, userId: (r.requested_by as string | null) ?? null,
      branchId: (r.actor_branch_id as string | null) ?? null, roles: (r.actor_roles as string[]) ?? [],
    };
  });
}

const touch = (tenantId: string, id: string, stage?: string) =>
  withTenant(tenantId, (tx) =>
    tx.execute(sql`
      UPDATE zoho_load_jobs SET heartbeat_at = now(), updated_at = now(), stage = COALESCE(${stage ?? null}, stage)
       WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid AND state = 'running'
    `)
  );

/** Run one queued job, if any. Returns what it did (for the worker's log). */
export async function runNextLoadJob(): Promise<{ id: string; module: string; state: "done" | "failed" } | null> {
  const job = await claim();
  if (!job) return null;
  const beat = setInterval(() => void touch(job.tenantId, job.id).catch(() => undefined), HEARTBEAT_MS);
  try {
    if (!job.userId) throw new Error("The job has no requesting user, so it cannot run with anyone's access.");
    const result = await loadFf33(
      { tenantId: job.tenantId, userId: job.userId, branchId: job.branchId, roles: job.roles },
      job.module,
      { dryRun: job.dryRun, unmatchedToMe: job.unmatchedToMe, onStage: async (s) => { await touch(job.tenantId, job.id, s); } },
    );
    const stored = trimResult(result);
    await withTenant(job.tenantId, (tx) =>
      tx.execute(sql`
        UPDATE zoho_load_jobs SET state = 'done', result = ${JSON.stringify(stored)}::jsonb, stage = NULL, error = NULL, finished_at = now(), updated_at = now()
         WHERE tenant_id = ${job.tenantId}::uuid AND id = ${job.id}::uuid
      `)
    );
    return { id: job.id, module: job.module, state: "done" };
  } catch (err) {
    // The reason is kept with the job — never an empty screen.
    await withTenant(job.tenantId, (tx) =>
      tx.execute(sql`
        UPDATE zoho_load_jobs SET state = 'failed', error = ${failureMessage(err)}, stage = NULL, finished_at = now(), updated_at = now()
         WHERE tenant_id = ${job.tenantId}::uuid AND id = ${job.id}::uuid
      `)
    );
    console.error("[zoho-load] job failed", job.id, job.module, err);
    return { id: job.id, module: job.module, state: "failed" };
  } finally {
    clearInterval(beat);
  }
}
