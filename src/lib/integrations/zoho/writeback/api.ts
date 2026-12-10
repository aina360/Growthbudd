/**
 * The Zoho CRM REST calls the write-back needs: read records by id, insert,
 * update, COQL and the user list. Every write goes out with `trigger: []`, so
 * Zoho's own workflow rules, approvals and blueprints do NOT fire on a record
 * Aina copies across — a Zoho rule that emails a client on "contact created"
 * would otherwise send a second copy of what Aina already sent.
 */
import { apiDomain } from "../datacenters";
import type { ZohoConnection } from "../credentials";
import { accessTokenFor } from "../client";

const V = "v8";

export type ZohoRecord = Record<string, any>;
export type WriteResult = { ok: boolean; id?: string; error?: string };

async function call(conn: ZohoConnection, method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  const token = await accessTokenFor(conn);
  const res = await fetch(`${apiDomain(conn.dataCenter)}/crm/${V}${path}`, {
    method,
    headers: { Authorization: `Zoho-oauthtoken ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  // 204 = nothing found (COQL, GET by ids).
  const json = res.status === 204 ? {} : await res.json().catch(() => ({}));
  return { status: res.status, json };
}

function describeError(r: any, fallback: string): string {
  if (!r) return fallback;
  const field = r.details?.api_name ? ` (${r.details.api_name}${r.details.json_path ? ` · ${r.details.json_path}` : ""})` : "";
  return `${r.code ?? "ERROR"}: ${r.message ?? fallback}${field}`.slice(0, 500);
}

function results(json: any, n: number, status: number): WriteResult[] {
  const rows: any[] = Array.isArray(json?.data) ? json.data : [];
  return Array.from({ length: n }, (_, i) => {
    const r = rows[i];
    if (r && (r.code === "SUCCESS" || r.status === "success")) return { ok: true, id: r.details?.id != null ? String(r.details.id) : undefined };
    return { ok: false, error: describeError(r, json?.message ?? `HTTP ${status}`) };
  });
}

/** Create up to 100 records. */
export async function insertRecords(conn: ZohoConnection, module: string, data: ZohoRecord[]): Promise<WriteResult[]> {
  if (!data.length) return [];
  const { status, json } = await call(conn, "POST", `/${encodeURIComponent(module)}`, { data, trigger: [] });
  return results(json, data.length, status);
}

/** Update up to 100 records; each carries its `id`. Only the fields sent change. */
export async function updateRecords(conn: ZohoConnection, module: string, data: ZohoRecord[]): Promise<WriteResult[]> {
  if (!data.length) return [];
  const { status, json } = await call(conn, "PUT", `/${encodeURIComponent(module)}`, { data, trigger: [] });
  return results(json, data.length, status);
}

/**
 * Read records by id, with the fields named (Zoho takes 50 fields and 100 ids a
 * call, so a wide record is read in two goes). A record that is gone is simply
 * absent. The list call never returns subform rows — use getFullRecord for those.
 */
export async function getRecords(conn: ZohoConnection, module: string, ids: string[], fields: string[]): Promise<Map<string, ZohoRecord>> {
  const out = new Map<string, ZohoRecord>();
  const all = [...new Set(fields)].filter((f) => f !== "id");
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    for (let f = 0; f < Math.max(all.length, 1); f += 45) {
      const q = new URLSearchParams({ ids: chunk.join(","), fields: ["id", ...all.slice(f, f + 45)].join(",") });
      const { status, json } = await call(conn, "GET", `/${encodeURIComponent(module)}?${q}`);
      if (status >= 400) throw new Error(`Zoho read of ${module} failed: ${describeError(json, `HTTP ${status}`)}`);
      for (const r of (json?.data ?? []) as ZohoRecord[]) out.set(String(r.id), { ...(out.get(String(r.id)) ?? {}), ...r });
    }
  }
  return out;
}

/** One record with everything on it, subform rows included; null when it is gone. */
export async function getFullRecord(conn: ZohoConnection, module: string, id: string): Promise<ZohoRecord | null> {
  const { status, json } = await call(conn, "GET", `/${encodeURIComponent(module)}/${encodeURIComponent(id)}`);
  if (status === 404 || json?.code === "INVALID_DATA") return null;
  if (status >= 400) throw new Error(`Zoho read of ${module} failed: ${describeError(json, `HTTP ${status}`)}`);
  return ((json?.data ?? [])[0] as ZohoRecord) ?? null;
}

/** Run a COQL SELECT. Values in the query must already be quoted with `coqlString`. */
export async function coql(conn: ZohoConnection, query: string): Promise<{ rows: ZohoRecord[]; more: boolean }> {
  const { status, json } = await call(conn, "POST", "/coql", { select_query: query });
  if (status === 204) return { rows: [], more: false };
  if (status >= 400) throw new Error(`Zoho COQL failed: ${describeError(json, `HTTP ${status}`)}`);
  return { rows: (json?.data ?? []) as ZohoRecord[], more: !!json?.info?.more_records };
}

/** A COQL string literal. */
export function coqlString(v: string): string {
  return `'${String(v).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

export type ZohoUser = { id: string; name: string; email: string; active: boolean };

export async function listUsers(conn: ZohoConnection): Promise<ZohoUser[]> {
  const out: ZohoUser[] = [];
  for (let page = 1; page <= 10; page++) {
    const { status, json } = await call(conn, "GET", `/users?type=AllUsers&per_page=200&page=${page}`);
    if (status >= 400) throw new Error(`Zoho users read failed: ${describeError(json, `HTTP ${status}`)}`);
    for (const u of (json?.users ?? []) as Array<Record<string, unknown>>) {
      out.push({ id: String(u.id), name: String(u.full_name ?? ""), email: String(u.email ?? "").toLowerCase(), active: u.status === "active" });
    }
    if (!json?.info?.more_records) break;
  }
  return out;
}
