/**
 * NSE MF Invest (NMF II) — the KYC status check by PAN.
 *
 *   POST {host}/nsemfdesk/api/v2/reports/CLIENT_KYC_REPORT   { "pan_no": "PAN1,PAN2…" }
 *   (v1.9.8; it replaced utility/KYC_CHECK, which NSE withdrew)
 *
 * Every call carries the firm's OWN credentials (lib/kyc/credentials.ts) and
 * must leave from an IP the firm has had NSE whitelist against its user — a
 * 403 means the header is wrong or the IP is not mapped. NSE's network (Akamai)
 * also drops requests without browser-like headers, so those are sent too
 * (NSE FAQ 1.4, "connection level" headers).
 *
 * No database here: a call is made OUTSIDE any transaction, and the caller
 * records the answer (lib/kyc/refresh.ts).
 */

import { nseAuthorization, type NseAuthInput } from "./nse-auth";

export const NSE_HOSTS = {
  live: "https://www.nseinvest.com",
  uat: "https://nseinvestuat.nseindia.com",
} as const;
export type NseEnv = keyof typeof NSE_HOSTS;

export type NseCredentials = NseAuthInput & { memberCode: string; env: NseEnv };

export type NseKycAnswer = {
  pan: string | null;
  name: string | null;
  flag: string | null;
  remark: string | null;
  kraName: string | null;
  statusDate: string | null;
};

export type NseCallResult =
  | { ok: true; answer: NseKycAnswer }
  /** auth: 401/403 — wrong credentials or IP not whitelisted; stop calling for this firm. */
  | { ok: false; kind: "auth" | "http" | "network" | "bad_response" | "not_found"; status?: number; message: string };

const TIMEOUT_MS = 20_000;

export function nseHeaders(creds: NseCredentials): Record<string, string> {
  const host = NSE_HOSTS[creds.env];
  return {
    "Content-Type": "application/json",
    Accept: "*/*",
    "Accept-Language": "en-US",
    "Accept-Encoding": "gzip, deflate, br",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    Referer: `${host}/`,
    memberId: creds.memberCode,
    Authorization: nseAuthorization(creds),
  };
}

/** One field of a JSON body that may be anything. */
const field = (o: unknown, k: string): unknown => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined);

const str = (v: unknown) => (v == null || v === "" ? null : String(v).trim() || null);

/** The answer may arrive bare, wrapped in `data`, or as a one-element array. */
export function parseKycAnswer(body: unknown): NseKycAnswer | null {
  let o: any = body;
  if (o && typeof o === "object" && !Array.isArray(o) && o.data != null) o = o.data;
  if (Array.isArray(o)) o = o[0];
  if (!o || typeof o !== "object") return null;
  const remark = str(o.kyc_status_remark ?? o.status_remark);
  const flag = str(o.kyc_status);
  if (!remark && !flag) return null;
  return {
    pan: str(o.pan ?? o.pan_no ?? o.client_pan)?.toUpperCase() ?? null,
    name: str(o.name ?? o.holder_name),
    flag,
    remark,
    kraName: str(o.kra_name),
    statusDate: str(o.status_date),
  };
}

/** NSE's limit for one CLIENT_KYC_REPORT call. */
export const KYC_BATCH = 50;

/**
 * KYC status by PAN, up to 50 in one call (CLIENT_KYC_REPORT). It answers for
 * clients registered under the firm's member code; a PAN NSE has no row for is
 * "not_found" — no answer, never a status. One result per PAN asked.
 */
export async function nseKycCheckMany(creds: NseCredentials, pans: string[]): Promise<Map<string, NseCallResult>> {
  const asked = [...new Set(pans.map((p) => p.trim().toUpperCase()))].slice(0, KYC_BATCH);
  const out = new Map<string, NseCallResult>();
  if (!asked.length) return out;
  const day = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" }).format(d).replace(/\//g, "-");
  const now = new Date();
  const r = await nsePost(creds, "/nsemfdesk/api/v2/reports/CLIENT_KYC_REPORT", {
    pan_no: asked.join(","),
    client_code: "",
    from_date: day(new Date(now.getTime() - 6 * 86400_000)),
    to_date: day(now),
  });
  if (!r.ok) {
    for (const p of asked) out.set(p, r);
    return out;
  }
  const o = r.body && typeof r.body === "object" ? (r.body as Record<string, unknown>) : null;
  const rows = o ? o.report_data ?? o["report _data"] : null;
  const failed = String(o?.response_status ?? "").trim().toUpperCase() !== "S";
  const err = str(o?.error_remark) ?? str(o?.message) ?? "NSE's answer had no KYC status";
  if (!o || (failed && !/no\s*record|not\s*found|no\s*data/i.test(err))) {
    for (const p of asked) out.set(p, { ok: false, kind: "bad_response", status: r.status, message: err });
    return out;
  }
  // A joint holder's row can carry the first holder's PAN: read the first holder's row first.
  const joint = (x: unknown) => (/^(2|3|SEC|THI|GUA|JOINT)/i.test(String(field(x, "holding_type") ?? "").trim()) ? 1 : 0);
  for (const row of (Array.isArray(rows) ? [...rows] : []).sort((a, b) => joint(a) - joint(b))) {
    const a = parseKycAnswer(row);
    if (a?.pan && asked.includes(a.pan) && !out.has(a.pan)) out.set(a.pan, { ok: true, answer: a });
  }
  for (const p of asked) if (!out.has(p)) out.set(p, { ok: false, kind: "not_found", message: "NSE has no client with this PAN under the firm's member code, so it has no KYC answer. Register the client on NSE first." });
  return out;
}

export async function nseKycCheck(creds: NseCredentials, pan: string): Promise<NseCallResult> {
  return (await nseKycCheckMany(creds, [pan])).get(pan.trim().toUpperCase())!;
}

/** What an HTTP error from NSE means, when NSE itself says nothing useful. */
export function httpHint(status: number): string {
  switch (status) {
    case 400:
      return "NSE could not read the request (HTTP 400). Check the client's and scheme's details.";
    case 404:
    case 405:
    case 415:
      return `NSE did not accept this call (HTTP ${status}). Check the UAT / Live choice in the NSE settings.`;
    case 422:
      return "NSE found a detail it does not accept (HTTP 422).";
    case 429:
      return "NSE is getting too many requests. Try again in a minute.";
    case 502:
    case 503:
    case 504:
      return "NSE is not responding right now. Check the status before sending it again.";
    default:
      return `NSE answered HTTP ${status}`;
  }
}

/** Any NSE MF Invest call's outcome, before the endpoint's own reading of it. */
export type NseHttpResult =
  | { ok: true; status: number; body: unknown; text: string }
  | { ok: false; kind: "auth" | "http" | "network" | "bad_response"; status?: number; message: string };

/**
 * POST one NSE MF Invest endpoint (`path` from /nsemfdesk/…) with the firm's
 * own keys. A 401/403 is "auth" (keys or IP refused); a body that is not JSON
 * comes back as `text` with body null (MASTER_DOWNLOAD answers with a file).
 * Never called inside a database transaction.
 */
export async function nsePost(creds: NseCredentials, path: string, payload: unknown, timeoutMs = TIMEOUT_MS): Promise<NseHttpResult> {
  const url = `${NSE_HOSTS[creds.env]}${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: nseHeaders(creds),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (e) {
    return { ok: false, kind: "network", message: (e as Error)?.message ?? "NSE did not answer" };
  }
  const text = await res.text().catch(() => "");
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (res.status === 401 || res.status === 403) {
    const msg = str(field(body, "message")) ?? "Invalid authorization header or IP address not mapped with user.";
    return { ok: false, kind: "auth", status: res.status, message: msg };
  }
  if (!res.ok) {
    const msg = str(field(body, "message")) ?? str(field(body, "error_remark")) ?? httpHint(res.status);
    return { ok: false, kind: "http", status: res.status, message: msg };
  }
  return { ok: true, status: res.status, body, text };
}
