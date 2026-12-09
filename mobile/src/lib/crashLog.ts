/**
 * What broke, kept so the user can send it to us. Release builds hide the
 * error text on screen, and Sentry only reports when a DSN is configured — so
 * every boundary (screen, section, root) records here: the message, the JS
 * stack, React's component stack and the route. The error screen's "Share
 * details" puts that text in the share sheet (Copy / WhatsApp / mail), and
 * "Report problem" files it as a bug ticket through the CRM's own support
 * endpoint (POST /api/support/tickets) — only when the user taps it.
 *
 * Nothing about the client is added: only what the error itself carries.
 */

import { Platform } from "react-native";
import Constants from "expo-constants";
import { captureException } from "./sentry";

export interface CrashEntry {
  id: number;
  at: string;
  where: string;
  route: string | null;
  message: string;
  name: string;
  stack: string | null;
  componentStack: string | null;
}

const MAX = 10;
const entries: CrashEntry[] = [];
let seq = 0;

function describe(error: unknown): { name: string; message: string; stack: string | null } {
  if (error instanceof Error) return { name: error.name || "Error", message: error.message || "(no message)", stack: error.stack ?? null };
  if (typeof error === "string") return { name: "Error", message: error, stack: null };
  try {
    return { name: "Error", message: JSON.stringify(error)?.slice(0, 500) ?? String(error), stack: null };
  } catch {
    return { name: "Error", message: "(unprintable error)", stack: null };
  }
}

/** Record a caught render error (and forward it to Sentry when configured). */
export function recordError(
  error: unknown,
  ctx: { where: string; route?: string | null; componentStack?: string | null },
): CrashEntry {
  const d = describe(error);
  const last = entries[0];
  // React may report the same error twice (dev double-render, retry loop).
  if (last && last.message === d.message && last.where === ctx.where && Date.now() - Date.parse(last.at) < 1500) {
    if (!last.componentStack && ctx.componentStack) last.componentStack = ctx.componentStack;
    return last;
  }
  const entry: CrashEntry = {
    id: ++seq,
    at: new Date().toISOString(),
    where: ctx.where,
    route: ctx.route ?? null,
    message: d.message,
    name: d.name,
    stack: d.stack,
    componentStack: ctx.componentStack ?? null,
  };
  entries.unshift(entry);
  if (entries.length > MAX) entries.length = MAX;
  try {
    captureException(error, { where: ctx.where, route: ctx.route ?? undefined, componentStack: ctx.componentStack ?? undefined });
  } catch {
    // Reporting must never be the second crash.
  }
  return entry;
}

/** The most recent errors, newest first. */
export function recentErrors(): readonly CrashEntry[] {
  return entries;
}

/** For tests. */
export function clearErrors(): void {
  entries.length = 0;
}

function trimLines(s: string | null, max: number): string | null {
  if (!s) return null;
  const lines = s.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
  return lines.slice(0, max).join("\n") + (lines.length > max ? `\n… ${lines.length - max} more` : "");
}

/** Plain text a person can paste into WhatsApp or an email to us. */
export function crashReportText(entry: CrashEntry): string {
  const version = Constants.expoConfig?.version ?? "?";
  const osVer = String(Platform.Version ?? "");
  return [
    `Aina CRM app error`,
    `App ${version} · ${Platform.OS} ${osVer}`,
    `When: ${entry.at}`,
    `Where: ${entry.where}${entry.route ? ` · ${entry.route}` : ""}`,
    `Error: ${entry.name}: ${entry.message}`,
    entry.componentStack ? `\nComponents:\n${trimLines(entry.componentStack, 12)}` : null,
    entry.stack ? `\nStack:\n${trimLines(entry.stack, 15)}` : null,
  ].filter(Boolean).join("\n");
}

/** Subject line for a support ticket (the endpoint caps it at 300). */
export function crashReportSubject(entry: CrashEntry): string {
  return `App error${entry.route ? ` on ${entry.route}` : ""}: ${entry.message}`.slice(0, 280);
}
