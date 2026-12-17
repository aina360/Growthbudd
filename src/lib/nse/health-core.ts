/** The health check's verdicts (lib/nse/health.ts) — pure, so they are tested. */
import type { NseHealthStep } from "@/lib/kyc/credentials";
import type { NseHttpResult } from "@/lib/kyc/nse-client";
import { readReport } from "./payloads";
import { draftFromClient, type UccForm } from "./ucc";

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

// ─── UAT only: a made-up client to prove registration end to end ────────────

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const pick = (rnd: () => number, from: string) => from[Math.floor(rnd() * from.length) % from.length];
const digits = (rnd: () => number, n: number) => Array.from({ length: n }, () => Math.floor(rnd() * 10) % 10).join("");

/** A PAN-shaped value for an individual (4th letter P). UAT test data only. */
export function testPan(rnd: () => number = Math.random): string {
  return `${pick(rnd, LETTERS)}${pick(rnd, LETTERS)}${pick(rnd, LETTERS)}P${pick(rnd, LETTERS)}${digits(rnd, 4)}${pick(rnd, LETTERS)}`;
}

/**
 * The registration the health check sends on UAT keys: a fictitious resident
 * individual, built through the SAME draftFromClient → uccPayload path a real
 * client takes, so a pass proves the CRM's own mapping. Never used in Live.
 */
export function uatTestRegistration(opts: { pan?: string | null; rnd?: () => number } = {}): UccForm {
  const rnd = opts.rnd ?? Math.random;
  const pan = (opts.pan ?? "").trim().toUpperCase() || testPan(rnd);
  const form = draftFromClient({
    name: "Aina Health Check",
    pan,
    dob: "1990-01-15",
    gender: "M",
    email: "healthcheck@example.com",
    phone: "9000000000",
    investorCategory: "individual",
    taxStatus: "Resident Individual",
    occupation: "Salaried",
    incomeRange: "₹5L – ₹15L",
    modeOfHolding: "single",
    birthPlace: "Mumbai",
    ckycNumber: null,
    mobileRelation: "Self",
    emailRelation: "Self",
    address: { line1: "1 Test Street, Fort", city: "Mumbai", state: "Maharashtra", pincode: "400001", country: "India" },
    nominees: [{ name: "Aina Test Nominee", relation: "Spouse", dob: "1991-02-20", mobile: "9000000001", pan: testPan(rnd) }],
    nominationOptOut: false,
    guardian: null,
    nri: null,
    secondHolderFirstName: null,
    secondHolderLastName: null,
    bankIfsc: "HDFC0000001",
    firmDematPhysical: "P",
  });
  // A code nobody uses: AH + 8 digits (NSE allows 10 characters).
  form.clientCode = `AH${digits(rnd, 8)}`;
  form.bank.accountNo = `5010${digits(rnd, 10)}`;
  return form;
}
