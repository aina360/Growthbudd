/**
 * Link existing NSE client codes in one pass (Settings → NSE → "Link existing
 * client codes", page /dashboard/nse-orders/link-clients). Owner only.
 *
 * 1. The scan reads NSE's client master week by week (NSE serves at most seven
 *    days a call) from a start date the owner picks, a few weeks per request,
 *    so the page shows progress and a closed tab simply resumes. Each code is
 *    kept in nse_ucc_candidates — name, PAN, tax status, holding; never a
 *    bank account.
 * 2. Each code is matched to clients by PAN, at the moment the list is read
 *    (ucc-link-core.ts), so a client added since is picked up.
 * 3. The owner links every safe match at once, or picks / dismisses the rest.
 *    Every link re-checks the match inside the write and is audited like a
 *    link from the client page.
 *
 * NSE is never called inside a database transaction.
 */
import { and, eq, sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { investors } from "@/db/schema/investors";
import { nseUccCandidates } from "@/db/schema/nse";
import { getNseCredentials, getNseState, noteNseState } from "@/lib/kyc/credentials";
import { nsePost } from "@/lib/kyc/nse-client";
import { recordAudit } from "@/lib/audit";
import { NSE_PATHS, addDaysIso, dmyDash, indiaTodayIso, readReport } from "./payloads";
import {
  MATCH_LABEL,
  candidateFromRow,
  classifyCandidate,
  mayLink,
  resumeFrom,
  scanWindows,
  type CandidateMatch,
  type MatchKind,
  type PanClient,
} from "./ucc-link-core";

const SYS = { roles: ["system"] };
/** Weeks read per request — ~12 NSE calls, well inside a request's time. */
const WEEKS_PER_STEP = 12;
/** The earliest start a scan may take. */
export const SCAN_EARLIEST = "2010-01-01";

type Fail = { ok: false; error: string; status?: number };

export type ScanProgress = {
  from: string | null;
  next: string | null;
  doneAt: string | null;
  running: boolean;
  /** 0–100 through the weeks from `from` to today. */
  percent: number;
};

function progressOf(from: string | null, next: string | null, doneAt: string | null): ScanProgress {
  const today = indiaTodayIso();
  if (!from || !next) return { from, next, doneAt, running: false, percent: doneAt ? 100 : 0 };
  const total = Math.max(1, Date.parse(today) - Date.parse(from));
  const done = Math.min(total, Math.max(0, Date.parse(next) - Date.parse(from)));
  const running = !doneAt;
  return { from, next, doneAt, running, percent: running ? Math.min(99, Math.round((done / total) * 100)) : 100 };
}

export async function scanProgress(tenantId: string): Promise<ScanProgress> {
  const st = await withTenant(tenantId, (tx) => getNseState(tx, tenantId), SYS);
  return progressOf(st.uccScanFrom, st.uccScanNext, st.uccScanDoneAt);
}

/** Start (or restart) the scan from a date. Codes already read are kept. */
export async function startUccScan(tenantId: string, userId: string, fromIso: string): Promise<{ ok: true; progress: ScanProgress } | Fail> {
  const today = indiaTodayIso();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromIso) || fromIso < SCAN_EARLIEST || fromIso > today) {
    return { ok: false, error: `Pick a start date between ${SCAN_EARLIEST.slice(0, 4)} and today.`, status: 400 };
  }
  const ok = await withTenant(tenantId, async (tx) => {
    if (!(await getNseCredentials(tx, tenantId))) return false;
    await noteNseState(tx, tenantId, { uccScanFrom: fromIso, uccScanNext: fromIso, uccScanDoneAt: null });
    await recordAudit(tx, { tenantId, actorUserId: userId, action: "integration.nse_ucc_scan_started", entityType: "tenant", entityId: tenantId, after: { from: fromIso } });
    return true;
  }, { userId });
  if (!ok) return { ok: false, error: "Connect NSE MF Invest first.", status: 400 };
  return { ok: true, progress: progressOf(fromIso, fromIso, null) };
}

/** Read the next few weeks of NSE's client list. Safe to call again after a failure: the cursor moves only past weeks read. */
export async function stepUccScan(tenantId: string): Promise<{ ok: true; progress: ScanProgress; read: number } | Fail> {
  const pre = await withTenant(tenantId, async (tx) => ({ creds: await getNseCredentials(tx, tenantId), st: await getNseState(tx, tenantId) }), SYS);
  if (!pre.creds) return { ok: false, error: "Connect NSE MF Invest first.", status: 400 };
  const { uccScanFrom: from, uccScanNext: next } = pre.st;
  if (!from || !next) return { ok: false, error: "Start the scan first.", status: 400 };
  if (pre.st.uccScanDoneAt) return { ok: true, progress: progressOf(from, next, pre.st.uccScanDoneAt), read: 0 };

  const today = indiaTodayIso();
  const windows = scanWindows(next, today, WEEKS_PER_STEP);
  let cursor = next;
  let read = 0;
  let error: string | null = null;
  for (const w of windows) {
    const r = await nsePost(pre.creds, NSE_PATHS.clientMaster, { client_code: "", pan: "", PAN: "", from_date: dmyDash(w.from), to_date: dmyDash(w.to) }, 60_000);
    if (!r.ok) {
      error = r.kind === "auth" ? "NSE refused the login — run the health check." : r.kind === "network" ? "NSE did not answer. Press Continue to retry." : r.message;
      break;
    }
    const rep = readReport(r.body);
    if (!rep.ok) {
      error = `NSE: ${rep.error}`;
      break;
    }
    const rows = rep.rows.map(candidateFromRow).filter((x): x is NonNullable<typeof x> => !!x);
    if (rows.length) {
      await withTenant(tenantId, async (tx) => {
        for (const c of rows) {
          await tx
            .insert(nseUccCandidates)
            .values({ tenantId, ...c, seenWeek: w.from })
            .onConflictDoUpdate({
              target: [nseUccCandidates.tenantId, nseUccCandidates.clientCode],
              set: { pan: c.pan, name: c.name, taxStatus: c.taxStatus, holding: c.holding, clientType: c.clientType, updatedAt: new Date() },
            });
        }
      }, SYS);
    }
    read += rows.length;
    cursor = w.to >= today ? "__done__" : addDaysIso(w.to, 1);
  }
  const finished = cursor === "__done__" || (!windows.length && !error);
  const newNext = finished ? resumeFrom(from, today) : cursor;
  const doneAt = finished ? new Date().toISOString() : null;
  await withTenant(tenantId, (tx) => noteNseState(tx, tenantId, { uccScanNext: newNext, uccScanDoneAt: doneAt }), SYS);
  if (error) return { ok: false, error, status: 502 };
  return { ok: true, progress: progressOf(from, newNext, doneAt), read };
}

/** Pick up registrations since the last scan finished. */
export async function rescanRecent(tenantId: string, userId: string): Promise<{ ok: true; progress: ScanProgress } | Fail> {
  const st = await withTenant(tenantId, (tx) => getNseState(tx, tenantId), SYS);
  if (!st.uccScanFrom) return { ok: false, error: "Start the scan first.", status: 400 };
  const next = st.uccScanNext ?? st.uccScanFrom;
  await withTenant(tenantId, async (tx) => {
    await noteNseState(tx, tenantId, { uccScanNext: next, uccScanDoneAt: null });
    await recordAudit(tx, { tenantId, actorUserId: userId, action: "integration.nse_ucc_scan_started", entityType: "tenant", entityId: tenantId, after: { from: next, recent: true } });
  }, { userId });
  return { ok: true, progress: progressOf(st.uccScanFrom, next, null) };
}

// ─── Matching ───────────────────────────────────────────────────────────────

type Raw = {
  id: string;
  client_code: string;
  pan: string | null;
  name: string | null;
  tax_status: string | null;
  holding: string | null;
  seen_week: string | null;
  status: "pending" | "linked" | "dismissed";
  linked_id: string | null;
  linked_name: string | null;
  pan_clients: PanClient[] | null;
};

export type CandidateView = {
  id: string;
  clientCode: string;
  pan: string | null;
  name: string | null;
  taxStatus: string | null;
  holding: string | null;
  seenWeek: string | null;
  status: "pending" | "linked" | "dismissed";
  match: CandidateMatch;
  matchLabel: string;
};

async function loadRaw(tx: Tx, tenantId: string, onlyId?: string): Promise<Raw[]> {
  const r = await tx.execute(sql`
    SELECT c.id, c.client_code, c.pan, c.name, c.tax_status, c.holding, c.seen_week::text AS seen_week, c.status,
           lk.id AS linked_id, lk.name AS linked_name,
           (SELECT json_agg(json_build_object('id', i.id, 'name', i.name, 'code', i.nse_ucc_code) ORDER BY i.name)
              FROM investors i
             WHERE i.tenant_id = c.tenant_id AND c.pan IS NOT NULL AND i.pan = c.pan
               AND i.deleted_at IS NULL AND i.merged_into_id IS NULL) AS pan_clients
      FROM nse_ucc_candidates c
      LEFT JOIN LATERAL (
        SELECT i.id, i.name FROM investors i
         WHERE i.tenant_id = c.tenant_id AND i.nse_ucc_code = c.client_code AND i.deleted_at IS NULL
         LIMIT 1
      ) lk ON true
     WHERE c.tenant_id = ${tenantId}::uuid
       ${onlyId ? sql`AND c.id = ${onlyId}::uuid` : sql``}
     ORDER BY c.name NULLS LAST, c.client_code
  `);
  return r.rows as Raw[];
}

function view(r: Raw): CandidateView {
  const match = classifyCandidate({ clientCode: r.client_code, pan: r.pan }, r.linked_id ? { id: r.linked_id, name: r.linked_name ?? "" } : null, r.pan_clients ?? []);
  return {
    id: r.id,
    clientCode: r.client_code,
    pan: r.pan,
    name: r.name,
    taxStatus: r.tax_status,
    holding: r.holding,
    seenWeek: r.seen_week,
    status: r.status,
    match,
    matchLabel: MATCH_LABEL[match.kind],
  };
}

export type CandidateList = {
  counts: Record<MatchKind | "dismissed", number>;
  total: number;
  rows: CandidateView[];
  truncated: boolean;
};

/** The codes read so far, matched now. `show` picks one group; dismissed codes are their own group. */
export async function listCandidates(tenantId: string, show: MatchKind | "dismissed", limit = 300): Promise<CandidateList> {
  const raw = await withTenant(tenantId, (tx) => loadRaw(tx, tenantId), SYS);
  const all = raw.map(view);
  const counts: CandidateList["counts"] = { exact: 0, ambiguous: 0, other_code: 0, none: 0, linked: 0, dismissed: 0 };
  const group = (v: CandidateView): MatchKind | "dismissed" => (v.match.kind === "linked" ? "linked" : v.status === "dismissed" ? "dismissed" : v.match.kind);
  for (const v of all) counts[group(v)]++;
  // One client, two codes (a single and a joint account): "link all" leaves both for a person.
  const perClient = new Map<string, number>();
  for (const v of all) if (v.status === "pending" && v.match.kind === "exact") perClient.set(v.match.investorId, (perClient.get(v.match.investorId) ?? 0) + 1);
  for (const v of all) if (v.match.kind === "exact" && (perClient.get(v.match.investorId) ?? 0) > 1) v.matchLabel = "Client has several codes — link one";
  const rows = all.filter((v) => group(v) === show);
  return { counts, total: all.length, rows: rows.slice(0, limit), truncated: rows.length > limit };
}

// ─── Linking ────────────────────────────────────────────────────────────────

async function linkOne(tx: Tx, tenantId: string, userId: string, raw: Raw, investorId: string, via: "bulk" | "picked"): Promise<string | null> {
  const v = view(raw);
  if (!mayLink(v.match, investorId)) return `${raw.client_code}: that client does not hold this code's PAN, or the code is already linked.`;
  const [before] = await tx
    .select({ code: investors.nseUccCode })
    .from(investors)
    .where(and(eq(investors.id, investorId), eq(investors.tenantId, tenantId)))
    .limit(1);
  if (!before) return `${raw.client_code}: client not found.`;
  await tx.update(investors).set({ nseUccCode: raw.client_code, updatedAt: new Date() }).where(and(eq(investors.id, investorId), eq(investors.tenantId, tenantId)));
  await tx
    .update(nseUccCandidates)
    .set({ status: "linked", investorId, linkedBy: userId, linkedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(nseUccCandidates.id, raw.id), eq(nseUccCandidates.tenantId, tenantId)));
  await recordAudit(tx, {
    tenantId,
    actorUserId: userId,
    action: "investor.nse_ucc_linked",
    entityType: "investor",
    entityId: investorId,
    before: { nseUccCode: before.code ?? null },
    after: { nseUccCode: raw.client_code, via: via === "bulk" ? "nse_client_list_bulk" : "nse_client_list" },
  });
  return null;
}

export async function linkCandidate(tenantId: string, userId: string, candidateId: string, investorId: string): Promise<{ ok: true } | Fail> {
  const err = await withTenant(tenantId, async (tx) => {
    const [raw] = await loadRaw(tx, tenantId, candidateId);
    if (!raw) return "That code is no longer in the list.";
    return linkOne(tx, tenantId, userId, raw, investorId, "picked");
  }, { userId });
  return err ? { ok: false, error: err, status: 409 } : { ok: true };
}

/** Link every code that matches exactly one client by PAN, that client having no code. */
export async function linkAllExact(tenantId: string, userId: string): Promise<{ ok: true; linked: number; skipped: number }> {
  return withTenant(tenantId, async (tx) => {
    const raw = await loadRaw(tx, tenantId);
    let linked = 0;
    let skipped = 0;
    const taken = new Set<string>();
    const openPerPan = new Map<string, number>();
    for (const x of raw) if (x.pan && x.status !== "dismissed" && !x.linked_id) openPerPan.set(x.pan, (openPerPan.get(x.pan) ?? 0) + 1);
    for (const r of raw) {
      if (r.status === "dismissed") continue;
      const v = view(r);
      if (v.match.kind !== "exact") continue;
      // Two codes for the same client (single + joint): link neither — a person picks.
      if (taken.has(v.match.investorId) || (openPerPan.get(r.pan ?? "") ?? 0) > 1) {
        skipped++;
        continue;
      }
      const err = await linkOne(tx, tenantId, userId, r, v.match.investorId, "bulk");
      if (err) skipped++;
      else {
        linked++;
        taken.add(v.match.investorId);
      }
    }
    return { ok: true as const, linked, skipped };
  }, { userId });
}

export async function dismissCandidate(tenantId: string, userId: string, candidateId: string, undo = false): Promise<{ ok: true } | Fail> {
  const n = await withTenant(tenantId, async (tx) => {
    const rows = await tx
      .update(nseUccCandidates)
      .set({ status: undo ? "pending" : "dismissed", updatedAt: new Date() })
      .where(and(eq(nseUccCandidates.id, candidateId), eq(nseUccCandidates.tenantId, tenantId)))
      .returning({ id: nseUccCandidates.id });
    return rows.length;
  }, { userId });
  return n ? { ok: true } : { ok: false, error: "That code is no longer in the list.", status: 404 };
}
