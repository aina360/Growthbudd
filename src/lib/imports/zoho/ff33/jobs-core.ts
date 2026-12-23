/**
 * Pure rules for the background preview / load jobs (2026-12-23). No I/O.
 *
 * The screen only queues a job; the worker runs it and stores the outcome in `zoho_load_jobs`, so a
 * request never waits on a long load (a 6,500-client preview outlasted the load balancer's idle
 * timeout and answered 502 with nothing).
 */

/** A running job whose heartbeat is older than this is failed as interrupted (the worker stopped). */
export const STALE_AFTER_MS = 10 * 60_000;
/** How often the worker touches a running job. */
export const HEARTBEAT_MS = 15_000;
/** Most rows kept in a stored result — the counts are exact, the list says when it was cut. */
export const MAX_STORED_ROWS = 1000;
const MAX_LINES = 300;

export const LOAD_JOB_STATES = ["queued", "running", "done", "failed"] as const;
export type LoadJobState = (typeof LOAD_JOB_STATES)[number];

export const isActive = (state: string): boolean => state === "queued" || state === "running";

export function isStale(heartbeatAt: Date | string | null | undefined, now: Date = new Date()): boolean {
  if (!heartbeatAt) return false;
  return now.getTime() - new Date(heartbeatAt).getTime() > STALE_AFTER_MS;
}

/** What a failure looks like on the screen: the message, never an empty box. */
export function failureMessage(err: unknown): string {
  const m = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const text = m.replace(/\s+/g, " ").trim();
  return (text || "The job stopped on an error that gave no message — check the worker log.").slice(0, 2000);
}

export const INTERRUPTED_MESSAGE =
  "The worker stopped while this was running (a deploy or restart). A preview saved nothing; a load is safe to run again — it adds only what is not in Aina yet.";

/** Drop what is too big to keep and say so (rows and long lists are cut; counts are not). */
export function trimResult<T extends { detail?: unknown; skippedRows?: unknown[]; warningRows?: unknown[]; skippedByReason?: unknown[]; breakdown?: unknown[]; notes?: string[] }>(
  result: T,
): T & { truncated?: string[] } {
  const out: T & { truncated?: string[] } = { ...result };
  delete out.detail;
  const cut: string[] = [];
  const cap = <K extends "skippedRows" | "warningRows" | "skippedByReason" | "breakdown">(k: K, max: number) => {
    const v = out[k];
    if (Array.isArray(v) && v.length > max) {
      cut.push(`${k}: first ${max} of ${v.length}`);
      (out as Record<string, unknown>)[k] = v.slice(0, max);
    }
  };
  cap("skippedRows", MAX_STORED_ROWS);
  cap("warningRows", MAX_STORED_ROWS);
  cap("skippedByReason", MAX_LINES);
  cap("breakdown", MAX_LINES);
  if (cut.length) out.truncated = cut;
  return out;
}
