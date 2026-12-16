/** The health check's verdicts (lib/nse/health.ts) — pure, so they are tested. */
import type { NseHealthStep } from "@/lib/kyc/credentials";
import type { NseHttpResult } from "@/lib/kyc/nse-client";
import { readReport } from "./payloads";

/** One report call, read the same way the CRM reads it every day. */
export function judgeReport(r: NseHttpResult): Pick<NseHealthStep, "status" | "detail"> {
  if (!r.ok) {
    if (r.kind === "auth") return { status: "fail", detail: "NSE refused the login. Check the keys, the member code and the whitelisted IP." };
    if (r.kind === "network") return { status: "fail", detail: "NSE did not answer." };
    return { status: "fail", detail: r.message };
  }
  const rep = readReport(r.body);
  if (!rep.ok) return { status: "warn", detail: `NSE answered with an error: ${rep.error}` };
  return { status: "pass", detail: rep.rows.length ? `Answered with ${rep.rows.length} row(s).` : "Answered (nothing to report)." };
}

/** True when the overall check should be read as healthy. */
export function healthOk(steps: NseHealthStep[]): boolean {
  return steps.every((s) => s.status === "pass" || s.status === "skip");
}
