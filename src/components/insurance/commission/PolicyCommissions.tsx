/** "Commission" on a policy: its payins and payouts, with the two add buttons. */
import type { Tx } from "@/db/client";
import { InlineEmpty } from "@/components/common/EmptyState";
import { can } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/session";
import { istToday } from "@/lib/dates/ist-input";
import { policyCommissions, searchPolicies, type CommissionRow, type PolicyChoice } from "@/lib/insurance/commission/list";
import { CommissionDialog } from "./CommissionDialog";
import { CommissionTable } from "./CommissionTable";

export type PolicyCommissionData = { rows: CommissionRow[]; policy: PolicyChoice | null };
export async function loadPolicyCommission(tx: Tx, session: SessionUser, policyId: string): Promise<PolicyCommissionData> {
  return { rows: await policyCommissions(tx, session, policyId), policy: (await searchPolicies(tx, session, { id: policyId }))[0] ?? null };
}

export function PolicyCommissions({ session, data }: { session: SessionUser; data: PolicyCommissionData }) {
  const canWrite = can(session.roles, "insurance.write", session.permissions);
  return (
    <section className="card-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4">
        <h2 className="section-title">Commission</h2>
        {canWrite && data.policy && (
          <div className="flex gap-2">
            <CommissionDialog policy={data.policy} kind="payin" label="Payin" variant="secondary" size="sm" />
            <CommissionDialog policy={data.policy} kind="payout" label="Payout" variant="secondary" size="sm" />
          </div>
        )}
      </div>
      {data.rows.length === 0 ? <div className="px-5 pb-5"><InlineEmpty message="No commission recorded on this policy." /></div>
        : <CommissionTable rows={data.rows} today={istToday()} canWrite={canWrite} onPolicy />}
    </section>
  );
}
