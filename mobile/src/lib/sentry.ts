/**
 * Crash reporting. A render crash used to be invisible: the user saw the
 * error boundary, nobody else heard about it. With a DSN configured every
 * uncaught JS error, native crash and boundary-caught error is reported with
 * release + device context.
 *
 * Configuration is env-only so no DSN is committed:
 *   EXPO_PUBLIC_SENTRY_DSN     — from Sentry → Project → Client Keys. Without
 *                                it every function here is a no-op.
 *   EXPO_PUBLIC_SENTRY_IN_DEV  — "1" to also report from `expo start` sessions
 *                                (off by default: dev red-boxes are noise).
 * Source-map upload at build time additionally wants SENTRY_ORG / SENTRY_PROJECT
 * / SENTRY_AUTH_TOKEN as EAS secrets (the config plugin reads them).
 *
 * PII: `sendDefaultPii` stays off and we set only the user *id*. Every event and
 * breadcrumb is scrubbed before it is sent (`scrub` below — NDA v3.1, Schedule A):
 * PAN, Aadhaar, e-mail addresses, long numbers (bank account, folio, mobile) and
 * rupee amounts are hidden, request / response bodies and query strings are dropped,
 * and anything that looks like a password, token or key is removed by its name.
 */

import * as Sentry from "@sentry/react-native";
import Constants from "expo-constants";

const DSN = process.env.EXPO_PUBLIC_SENTRY_DSN;
const IN_DEV = process.env.EXPO_PUBLIC_SENTRY_IN_DEV === "1";

const SECRET_KEY = /^(pass(word)?|.*_?password|secret|.*token|authorization|cookie|api_?key|otp|pin|currentpassword)$/i;
/** Sentry's own identifiers and code positions — never rewritten. */
const KEEP = new Set(["event_id", "trace_id", "span_id", "parent_span_id", "release", "dist", "timestamp", "start_timestamp",
  "filename", "abs_path", "module", "function", "lineno", "colno", "platform", "sdk", "environment", "level", "type"]);
const TEXT_RULES: Array<[RegExp, string | ((m: string) => string)]> = [
  [/(?:₹|\bRs\.?|\bINR)\s*-?\d[\d,]*(?:\.\d+)?(?:\s*(?:L|Lakh|Lakhs|Lac|Cr|Crore|Crores|K)\b)?/gi, "₹•••"],
  [/\b[A-Z]{5}\d{4}[A-Z]\b/gi, "PAN •••"],
  [/\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/g, "••••"],
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "•••@•••"],
  [/(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, (m) => `••••${m.replace(/\D/g, "").slice(-4)}`],
  [/\b\d[\d/-]{7,}\d\b/g, (m) => {
    const d = m.replace(/\D/g, "");
    return d.length >= 9 ? `••••${d.slice(-4)}` : m;
  }],
];

function scrubText(t: string): string {
  let out = t;
  for (const [re, to] of TEXT_RULES) out = out.replace(re, to as any);
  return out;
}

/** Scrub every string in an event / breadcrumb, dropping secret-named fields. */
export function scrub<T>(value: T, depth = 0): T {
  if (depth > 8 || value == null) return value;
  if (typeof value === "string") return scrubText(value) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1)) as unknown as T;
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY.test(k)) continue;
      if (KEEP.has(k)) { out[k] = v; continue; }
      if (k === "data" && depth > 0 && typeof v === "string") continue; // request bodies
      out[k] = scrub(v, depth + 1);
    }
    return out as T;
  }
  return value;
}

function stripQuery(url: unknown): unknown {
  return typeof url === "string" ? url.split("?")[0] : url;
}

export const sentryEnabled = !!DSN && (!__DEV__ || IN_DEV);

export function initSentry(): void {
  if (!sentryEnabled) return;
  Sentry.init({
    dsn: DSN,
    environment: __DEV__ ? "development" : "production",
    release: `aina-crm-mobile@${Constants.expoConfig?.version ?? "0.0.0"}`,
    sendDefaultPii: false,
    // Keep performance sampling light — errors are the point here.
    tracesSampleRate: 0.1,
    enableAutoSessionTracking: true,
    beforeSend(event: any) {
      if (event.request) {
        delete event.request.data;
        delete event.request.cookies;
        delete event.request.headers;
        event.request.url = stripQuery(event.request.url);
        delete event.request.query_string;
      }
      return scrub(event);
    },
    beforeBreadcrumb(crumb: any) {
      if (crumb?.data) {
        if ("url" in crumb.data) crumb.data.url = stripQuery(crumb.data.url);
        delete crumb.data.body;
        delete crumb.data.response;
      }
      return scrub(crumb);
    },
  });
}

export function captureException(err: unknown, context?: Record<string, unknown>): void {
  if (!sentryEnabled) return;
  Sentry.captureException(err, context ? { extra: context } : undefined);
}

/** Identify the session by opaque user id only (see PII note above). */
export function setSentryUser(id: string | null): void {
  if (!sentryEnabled) return;
  Sentry.setUser(id ? { id } : null);
}

/** Wraps the root component for native crash + touch-event context. */
export function withSentry<C extends React.ComponentType<any>>(component: C): C {
  return sentryEnabled ? (Sentry.wrap(component as any) as unknown as C) : component;
}
