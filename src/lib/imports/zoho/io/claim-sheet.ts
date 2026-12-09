/**
 * The firm's own claims register (Investment Options, 2026-12-02): an Excel
 * workbook of two years of claims — the main register and the HPR sheet —
 * converted to SheetClaim rows outside the CRM and posted as module
 * "IO_Claim_Sheet" to /api/imports/zoho/io.
 *
 * Every row either UPDATES the claim already in the CRM or CREATES one:
 *
 *   match    claim no. + job (claim / additional / HPR); several with that key →
 *            the one with the same claimed amount, else one with no amount. A
 *            row with no claim no. matches on policy no. + intimation date +
 *            claimed amount. A claim already in the CRM is matched once per run
 *            (two additional claims under one claim no. stay two); a repeated
 *            row of the register updates the claim its first row created.
 *            The "Hospital / Garage" column says only which of the two, so it
 *            never replaces a hospital's name.
 *   update   the sheet is the register: every value it holds replaces the
 *            CRM's; a blank in the sheet keeps what the CRM has. Remarks are
 *            appended once.
 *   create   linked to the client through the POLICY NUMBER (the CRM's policy
 *            register), else a member — or group head — whose name matches
 *            exactly one live client (nameMatchKey), else saved without a
 *            client under the member's name.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { insuranceClaims, CLAIM_STATUSES } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { nameMatchKey } from "@/lib/rta/client-match";

type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export type SheetClaim = {
  sheet: "main" | "hpr";
  row: number;
  job: string;
  claimNo: string | null;
  member: string;
  head: string | null;
  groupCode: string | null;
  insurer: string | null;
  agency: string | null;
  sumInsured: number | null;
  intimationDate: string | null;
  intimationMode: "email" | "portal" | "phone" | "other" | null;
  intimatedBy: string | null;
  product: string | null;
  policyNo: string | null;
  claimMode: "cashless" | "reimbursement" | null;
  grievance: boolean;
  grievanceNote: string | null;
  hospitalOrGarage: string | null;
  fileReceivedOn: string | null;
  submissionDate: string | null;
  submittedBy: string | null;
  diagnosis: string | null;
  admissionDate: string | null;
  dischargeDate: string | null;
  followupCallBy: string | null;
  followupCallOn: string | null;
  paymentReceivedOn: string | null;
  settlementDate: string | null;
  claimed: number | null;
  settled: number | null;
  remarks: string | null;
  statusText: string | null;
  openClose: string | null;
  lastStatusOn: string | null;
};

/** The job a claim is: its own claim, an additional (supplementary) one, or HPR. */
export function jobGroup(job: string | null | undefined, claimType?: string | null): "claim" | "additional" | "hpr" {
  const j = String(job ?? "").toLowerCase();
  if (/hpr/.test(j)) return "hpr";
  if (/additional|supplement/.test(j)) return "additional";
  if (!j && claimType === "supplementary") return "additional";
  return "claim";
}

/** A claim no. as a key: no spaces (the register has stray non-breaking ones), upper case. */
export const claimNoKey = (v: string | null | undefined) => String(v ?? "").replace(/[\s ]+/g, "").toUpperCase();
/** Every number in a cell like "SR06874975//SR07163891". */
export const claimNoParts = (v: string | null | undefined) =>
  claimNoKey(v).split(/\/\/|,|;/).filter((p) => p && p !== "NA" && p !== "-");
export const policyNoKey = (v: string | null | undefined) => String(v ?? "").replace(/[\s ]+/g, "").toUpperCase();

/** The register's status words → the CRM's claim status. */
export function sheetClaimStatus(text: string | null, openClose: string | null, claimed: number | null, settled: number | null): ClaimStatus {
  const t = String(text ?? "").toLowerCase().trim();
  const paid = (settled ?? 0) > 0;
  const settledAs = (): ClaimStatus => ((claimed ?? 0) > 0 && (settled ?? 0) < (claimed ?? 0) ? "settled_partially" : "settled_fully");
  if (/reje|repud|reput/.test(t)) return "rejected";
  if (/deficien/.test(t)) return "query";
  if (/^intimat/.test(t)) return "claim_intimated";
  if (/file rec/.test(t)) return "file_received";
  if (/settle|pre.?post|^call|close|no more|open for ded/.test(t)) return paid ? settledAs() : /close|no more/.test(t) ? "withdrawn" : "under_process";
  if (/file sub|process|approv|investigat|grievance|mail done/.test(t)) return paid ? settledAs() : "under_process";
  if (paid) return settledAs();
  return /close/i.test(openClose ?? "") ? "withdrawn" : "under_process";
}

type Have = {
  id: string; claim_no: string | null; job: string | null; claim_type: string | null; claimed: string | null;
  policy_number: string | null; intimation_date: string | null; investor_id: string | null; policy_id: string | null;
  insurer: string | null; comments: string | null; details: Record<string, unknown> | null; claim_status: string | null;
};

export type SheetResult = { created: number; updated: number; linkedByPolicy: number; linkedByName: number; noClient: number; byStatus: Record<string, number> };

export async function importClaimSheet(tx: Tx, tenantId: string, rows: SheetClaim[], now: Date, actorUserId: string | null = null): Promise<SheetResult> {
  const out: SheetResult = { created: 0, updated: 0, linkedByPolicy: 0, linkedByName: 0, noClient: 0, byStatus: {} };
  const have = (await tx.execute(sql`
    SELECT id, details->>'claimNo' AS claim_no, details->>'job' AS job, claim_type, claimed_amount::text AS claimed,
           policy_number, intimation_date::text AS intimation_date, investor_id, policy_id, insurer, comments, details, claim_status
      FROM insurance_claims WHERE tenant_id = ${tenantId}::uuid
  `)).rows as Have[];
  const byKey = new Map<string, Have[]>();
  const add = (k: string, h: Have) => byKey.set(k, [...(byKey.get(k) ?? []), h]);
  const noNoKey = (policy: string | null, day: string | null, amount: number | null) => `NONO|${policyNoKey(policy)}|${day ?? ""}|${Math.round(amount ?? 0)}`;
  const index = (h: Have) => {
    const g = jobGroup(h.job, h.claim_type);
    const parts = claimNoParts(h.claim_no);
    if (parts.length) for (const p of parts) add(`${p}|${g}`, h);
    else add(noNoKey(h.policy_number, h.intimation_date, Number(h.claimed ?? 0)), h);
  };
  have.forEach(index);
  const used = new Set<string>();

  const policies = (await tx.execute(sql`
    SELECT p.id, p.investor_id, upper(regexp_replace(p.policy_number, '\\s', '', 'g')) AS no, i.rm_id, i.branch_id, i.name, i.email, i.phone
      FROM insurance_policies p JOIN investors i ON i.id = p.investor_id
     WHERE p.tenant_id = ${tenantId}::uuid AND p.policy_number IS NOT NULL AND i.deleted_at IS NULL
  `)).rows as Array<{ id: string; investor_id: string; no: string; rm_id: string | null; branch_id: string | null; name: string; email: string | null; phone: string | null }>;
  const policyByNo = new Map(policies.map((p) => [p.no, p]));
  const clients = (await tx.execute(sql`
    SELECT id, name, rm_id, branch_id, email, phone FROM investors
     WHERE tenant_id = ${tenantId}::uuid AND deleted_at IS NULL AND merged_into_id IS NULL
  `)).rows as Array<{ id: string; name: string; rm_id: string | null; branch_id: string | null; email: string | null; phone: string | null }>;
  const byName = new Map<string, Array<(typeof clients)[number]>>();
  for (const c of clients) {
    const k = nameMatchKey(c.name);
    if (k.split(" ").length >= 2) byName.set(k, [...(byName.get(k) ?? []), c]);
  }
  const oneByName = (n: string | null) => {
    const list = n ? byName.get(nameMatchKey(n)) : undefined;
    return list && list.length === 1 ? list[0] : null;
  };

  for (const r of rows) {
    const g = jobGroup(r.job);
    const status = sheetClaimStatus(r.statusText, r.openClose, r.claimed, r.settled);
    out.byStatus[status] = (out.byStatus[status] ?? 0) + 1;
    const parts = claimNoParts(r.claimNo);
    const keys = parts.length ? parts.map((p) => `${p}|${g}`) : [noNoKey(r.policyNo, r.intimationDate, r.claimed)];
    const cands = [...new Set(keys.flatMap((k) => byKey.get(k) ?? []))].filter((h) => !used.has(h.id));
    const match = cands.find((h) => Math.round(Number(h.claimed ?? 0)) === Math.round(r.claimed ?? 0))
      ?? cands.find((h) => !(Number(h.claimed ?? 0) > 0));

    const details: Record<string, unknown> = {
      job: g === "hpr" ? "HPR Claims" : g === "additional" ? "Additional Claim" : "Claim",
      claimNo: r.claimNo || undefined,
      productName: r.product || undefined,
      sumInsured: r.sumInsured || undefined,
      intimatedBy: r.intimatedBy || undefined,
      submittedBy: r.submittedBy || undefined,
      fileReceivedOn: r.fileReceivedOn || undefined,
      patientName: r.member || undefined,
      diagnosis: r.diagnosis || undefined,
      dischargeDate: r.dischargeDate || undefined,
      followupCallBy: r.followupCallBy || undefined,
      followupCallOn: r.followupCallOn || undefined,
      paymentReceivedOn: r.paymentReceivedOn || undefined,
      recentStatus: r.statusText || undefined,
      lastStatusOn: r.lastStatusOn || undefined,
      associates: r.agency ? `Agency: ${r.agency}` : undefined,
      groupCode: r.groupCode || undefined,
      deductionAmount: r.claimed != null && r.settled != null && r.settled > 0 && r.claimed > r.settled ? r.claimed - r.settled : undefined,
      sheetRow: `${r.sheet === "hpr" ? "HPR" : "Register"} ${r.row}`,
    };
    for (const k of Object.keys(details)) if (details[k] === undefined) delete details[k];
    const remark = [r.remarks, r.grievance ? `Grievance${r.grievanceNote ? `: ${r.grievanceNote}` : ""}` : null].filter(Boolean).join("\n");
    const mode = r.grievance ? "grievance" : r.claimMode;
    const claimType = g === "additional" ? "supplementary" : g === "hpr" ? "other" : "main_claim";

    if (match) {
      used.add(match.id);
      const comments = remark && !(match.comments ?? "").includes(remark.slice(0, 60))
        ? [match.comments, remark].filter(Boolean).join("\n") : match.comments;
      const policy = !match.policy_id && r.policyNo ? policyByNo.get(policyNoKey(r.policyNo)) : undefined;
      await tx.update(insuranceClaims).set({
        claimStatus: status,
        claimType,
        ...(mode ? { claimMode: mode } : {}),
        ...(r.intimationMode ? { intimationMode: r.intimationMode } : {}),
        ...(r.intimationDate ? { intimationDate: r.intimationDate } : {}),
        ...(r.submissionDate ? { submissionDate: r.submissionDate } : {}),
        ...(r.admissionDate ? { admissionDate: r.admissionDate } : {}),
        ...(r.settlementDate ? { settlementDate: r.settlementDate } : {}),
        ...(r.claimed != null ? { claimedAmount: String(r.claimed) } : {}),
        ...(r.settled != null ? { settledAmount: String(r.settled) } : {}),
        ...(!match.insurer && r.insurer ? { insurer: r.insurer } : {}),
        ...(!match.policy_number && r.policyNo ? { policyNumber: r.policyNo } : {}),
        ...(policy ? { policyId: policy.id, ...(match.investor_id ? {} : { investorId: policy.investor_id }) } : {}),
        comments,
        details: { ...(match.details ?? {}), ...details },
        updatedAt: now,
      }).where(sql`id = ${match.id}::uuid AND tenant_id = ${tenantId}::uuid`);
      // A status the register moves is the claim's status history, as on the
      // claim page: the Claims Dashboard reads it only from these audit rows.
      if (match.claim_status !== status) {
        await recordAudit(tx, {
          tenantId, actorUserId, action: "insurance_claim.update", entityType: "insurance_claim", entityId: match.id,
          before: { claimStatus: match.claim_status },
          after: { claimStatus: status, source: "claims_register" },
        });
        match.claim_status = status;
      }
      out.updated++;
      continue;
    }

    const policy = r.policyNo ? policyByNo.get(policyNoKey(r.policyNo)) : undefined;
    const byNameClient = policy ? null : oneByName(r.member) ?? oneByName(r.head);
    const client = policy
      ? { id: policy.investor_id, rm_id: policy.rm_id, branch_id: policy.branch_id, name: policy.name, email: policy.email, phone: policy.phone }
      : byNameClient;
    if (policy) out.linkedByPolicy++;
    else if (byNameClient) out.linkedByName++;
    else out.noClient++;
    const [row] = await tx.insert(insuranceClaims).values({
      tenantId,
      branchId: client?.branch_id ?? null,
      policyId: policy?.id ?? null,
      policyNumber: r.policyNo,
      insurer: r.insurer,
      investorId: client?.id ?? null,
      proposerName: (client?.name ?? r.member ?? r.head ?? "Claimant").slice(0, 200),
      email: client?.email ?? null,
      phone: client?.phone ?? null,
      claimStatus: status,
      policyDetails: [r.product, r.sumInsured ? `Sum insured ₹${r.sumInsured}` : null].filter(Boolean).join(" · ") || null,
      claimType,
      claimMode: mode,
      intimationMode: r.intimationMode,
      admissionDate: r.admissionDate,
      intimationDate: r.intimationDate,
      submissionDate: r.submissionDate,
      settlementDate: r.settlementDate,
      claimedAmount: String(r.claimed ?? 0),
      settledAmount: String(r.settled ?? 0),
      rmId: client?.rm_id ?? null,
      comments: [`Claims register · ${details.sheetRow}`, r.member && client && client.name !== r.member ? `Patient: ${r.member}` : null, remark].filter(Boolean).join("\n"),
      details,
      createdAt: now,
      updatedAt: now,
    }).returning({ id: insuranceClaims.id });
    await recordAudit(tx, {
      tenantId, actorUserId, action: "insurance_claim.create", entityType: "insurance_claim", entityId: row.id,
      after: { proposerName: (client?.name ?? r.member ?? r.head ?? "Claimant").slice(0, 200), policyNumber: r.policyNo, claimStatus: status, claimedAmount: String(r.claimed ?? 0), source: "claims_register" },
    });
    out.created++;
    // A later row with the same key (the register repeats a claim) updates this one.
    const h: Have = {
      id: row.id, claim_no: r.claimNo, job: details.job as string, claim_type: claimType, claimed: String(r.claimed ?? 0),
      policy_number: r.policyNo, intimation_date: r.intimationDate, investor_id: client?.id ?? null, policy_id: policy?.id ?? null,
      insurer: r.insurer, comments: null, details, claim_status: status,
    };
    index(h);
  }
  return out;
}
