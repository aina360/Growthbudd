/** Saves the claims of a spreadsheet, each on its own: a row that cannot be saved leaves the others. Server only. */

import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { insuranceClaims, insurancePolicies, investors } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth/session";
import { policyStatusForClaim } from "../claim-status";
import { insuranceClientScopeSql } from "../register-access";
import { claimOwners } from "./bulk";
import { claimOfRow } from "./import-core";

export type ImportResult = { inserted: number; skipped: number; errors: Array<{ rowIndex: number; error: string }> };
const key = (v: string) => v.toLowerCase().replace(/\s+/g, " ").trim();

export async function importClaims(tx: Tx, s: SessionUser, rows: Array<Record<string, unknown>>, mapping: Record<string, string>): Promise<ImportResult> {
  const out: ImportResult = { inserted: 0, skipped: 0, errors: [] }, t = s.tenantId;
  const owners = new Map((await claimOwners(tx, t)).map((u) => [key(u.name ?? ""), u.id]));
  const clientScope = await insuranceClientScopeSql(tx, s, sql`${investors.id}`, null), policyScope = await insuranceClientScopeSql(tx, s, sql`${insurancePolicies.investorId}`, sql`${insurancePolicies.policyType}`);
  for (let i = 0; i < rows.length; i++) {
    // As the person sees it in the sheet: the first row under the headings is 2.
    const fail = (error: string) => out.errors.push({ rowIndex: i + 2, error });
    const read = claimOfRow(rows[i], mapping);
    if ("error" in read) { fail(read.error); continue; }
    const c = read.claim, d = c.details, claimNo = String(d.claimNo ?? ""), intimationNo = String(d.intimationNo ?? "");
    const policies = c.policyNumber
      ? await tx.select({ id: insurancePolicies.id, investorId: insurancePolicies.investorId, insurer: insurancePolicies.insurer }).from(insurancePolicies)
          .where(and(eq(insurancePolicies.tenantId, t), sql`lower(btrim(${insurancePolicies.policyNumber})) = lower(${c.policyNumber.trim()})`, policyScope)).orderBy(sql`${insurancePolicies.policyStartDate} DESC NULLS LAST`).limit(1)
      : [];
    const policy = policies[0];
    // Without the policy, a client only when exactly one carries this very name.
    const named = policy ? [] : await tx.select({ id: investors.id }).from(investors)
      .where(and(eq(investors.tenantId, t), sql`lower(btrim(${investors.name})) = lower(${c.claimant})`, sql`${investors.deletedAt} IS NULL`, clientScope)).limit(2);
    const investorId = policy?.investorId ?? (named.length === 1 ? named[0].id : null);
    const [same] = await tx.select({ id: insuranceClaims.id }).from(insuranceClaims).where(and(eq(insuranceClaims.tenantId, t), claimNo || intimationNo
      ? sql`(${claimNo ? sql`lower(${insuranceClaims.details}->>'claimNo') = lower(${claimNo})` : sql`false`} OR ${intimationNo ? sql`lower(${insuranceClaims.details}->>'intimationNo') = lower(${intimationNo})` : sql`false`})`
      : sql`lower(${insuranceClaims.proposerName}) = lower(${c.claimant}) AND ${insuranceClaims.intimationDate} IS NOT DISTINCT FROM ${c.intimationDate}::date
          AND ${insuranceClaims.claimedAmount} = ${c.claimed}::numeric AND COALESCE(${insuranceClaims.policyNumber}, '') = ${c.policyNumber ?? ""}`)).limit(1);
    if (same) { out.skipped++; continue; }

    const id = randomUUID();
    try {
      await tx.transaction(async (sp) => {
        await sp.insert(insuranceClaims).values({
          id, tenantId: t, branchId: s.branchId ?? null, policyId: policy?.id ?? null, policyNumber: c.policyNumber, insurer: c.insurer || policy?.insurer || null, investorId,
          proposerName: c.claimant, claimStatus: c.status, claimMode: c.claimMode, policyDetails: c.policyDetails, admissionDate: c.admissionDate, intimationDate: c.intimationDate,
          submissionDate: c.submissionDate, settlementDate: c.settlementDate, claimedAmount: String(c.claimed), settledAmount: String(c.settled),
          rmId: owners.get(key(c.owner)) ?? s.userId, comments: c.comments, details: c.details, documents: [],
        });
        const next = policyStatusForClaim(c.status);
        if (policy && next) {
          await sp.update(insurancePolicies).set({ status: next, updatedAt: new Date() })
            .where(and(eq(insurancePolicies.id, policy.id), eq(insurancePolicies.tenantId, t), inArray(insurancePolicies.status, ["active", "claim_filed", "claim_settled"])));
        }
        await recordAudit(sp as unknown as Tx, {
          tenantId: t, actorUserId: s.userId, action: "insurance_claim.create", entityType: "insurance_claim", entityId: id,
          after: { proposerName: c.claimant, policyNumber: c.policyNumber, claimStatus: c.status, claimedAmount: c.claimed, from: "file import" },
        });
      });
      out.inserted++;
    } catch (e) {
      console.error("[claim import] row not saved", (e as Error)?.message);
      fail("Could not be saved");
    }
  }
  await recordAudit(tx, {
    tenantId: t, actorUserId: s.userId, action: "insurance_claim.bulk_import", entityType: "insurance_claim", entityId: null,
    meta: { inserted: out.inserted, skipped: out.skipped, errored: out.errors.length, totalRows: rows.length },
  });
  return out;
}
