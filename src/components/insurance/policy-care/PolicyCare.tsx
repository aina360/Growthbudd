/** What a firm with "insurancePolicyCare" sees on a policy beyond the schedule: its renewal, its owner and its endorsements. */
import Link from "next/link";
import { and, eq, ne } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { insurancePolicies, users, type InsurancePolicy } from "@/db/schema";
import { InlineEmpty } from "@/components/common/EmptyState";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/button-class";
import type { SessionUser } from "@/lib/auth/session";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/utils";
import { ENDORSEMENT_STATUS_LABEL, OUTCOME_LABEL, saysNo, whyNoOutcome, type EndorsementStatus } from "@/lib/insurance/policy-care/core";
import { endorsementValues, listEndorsements, policyOwners, setsOwner } from "@/lib/insurance/policy-care/service";
import { DeleteEndorsement } from "./DeleteEndorsement";
import { EndorsementDialog, type EndorsementRow } from "./EndorsementDialog";
import { NotRenewedDialog, ReopenRenewal } from "./NotRenewed";
import { OwnerSelect, type Owner } from "./OwnerSelect";
import { PremiumPaid } from "./PremiumPaid";

type Linked = { id: string; planName: string; policyNumber: string | null };
type Applied = { label: string; from: string | null; to: string | null } | null;
export type PolicyCare = {
  renews: Linked | null; renewedBy: Linked | null; owner: Owner | null; owners: Owner[];
  endorsements: Array<EndorsementRow & { change: Applied }>;
};

export async function loadPolicyCare(tx: Tx, session: SessionUser, p: InsurancePolicy): Promise<PolicyCare> {
  const cols = { id: insurancePolicies.id, planName: insurancePolicies.planName, policyNumber: insurancePolicies.policyNumber };
  const own = eq(insurancePolicies.tenantId, session.tenantId);
  const [renews] = p.renewedFromId ? await tx.select(cols).from(insurancePolicies).where(and(own, eq(insurancePolicies.id, p.renewedFromId))).limit(1) : [];
  const [renewedBy] = await tx.select(cols).from(insurancePolicies).where(and(own, eq(insurancePolicies.renewedFromId, p.id), ne(insurancePolicies.status, "cancelled"))).limit(1);
  const [owner] = p.soldByUserId ? await tx.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.tenantId, session.tenantId), eq(users.id, p.soldByUserId))).limit(1) : [];
  return {
    renews: renews ?? null, renewedBy: renewedBy ?? null, owner: owner ?? null,
    owners: setsOwner(session) ? await policyOwners(tx, session.tenantId) : [],
    endorsements: (await listEndorsements(tx, session.tenantId, p.id)).map((e) => ({ id: e.id, ...endorsementValues(e), applied: !!e.appliedAt, change: (e.applied as Applied) ?? null })),
  };
}

const PolicyLink = ({ p }: { p: Linked }) => <Link href={`/dashboard/insurance/${p.id}`} className="font-medium text-primary hover:underline">{p.policyNumber || p.planName}</Link>;

export function PolicyRenewal({ policy: p, care, canWrite }: { policy: InsurancePolicy; care: PolicyCare; canWrite: boolean }) {
  const details = (p.details ?? {}) as Record<string, unknown>;
  const open = !care.renewedBy && p.renewsHere !== false && whyNoOutcome(p) === null;
  const facts: Array<[string, React.ReactNode]> = [
    ["Owner", canWrite && care.owners.length > 0 ? <OwnerSelect policyId={p.id} owner={care.owner} owners={care.owners} /> : care.owner?.name ?? "Not set"],
    ["Policy with us", saysNo(details.withUs) ? "No" : "Yes"],
    ["Renewable", p.premiumFrequency === "single" || saysNo(details.renewable) ? "No" : "Yes"],
    ...(care.renews ? [["Renews", <PolicyLink key="r" p={care.renews} />] as [string, React.ReactNode]] : []),
    ...(care.renewedBy ? [["Renewed by", <PolicyLink key="b" p={care.renewedBy} />] as [string, React.ReactNode]] : []),
    ...(p.renewalOutcome ? [["Not renewed", `${OUTCOME_LABEL[p.renewalOutcome]}: ${p.renewalReason ?? ""}`] as [string, React.ReactNode]] : []),
  ];
  return (
    <section className="card-surface space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="section-title">Renewal &amp; owner</h2>
        {canWrite && open && (
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/dashboard/insurance/new?renew=${p.id}`} className={buttonClass("secondary", "sm")}>Record new policy</Link>
            {p.status === "active" && <PremiumPaid policyId={p.id} frequency={p.premiumFrequency} dueOn={p.nextPremiumDueDate} />}
            <NotRenewedDialog policyId={p.id} policy={[p.planName, p.policyNumber].filter(Boolean).join(" · ")} />
          </div>
        )}
        {canWrite && p.renewalOutcome && !care.renewedBy && <ReopenRenewal policyId={p.id} />}
      </div>
      <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-3">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="mb-1 text-xs text-muted-foreground">{label}</dt>
            <dd className="break-words font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const TONE: Record<EndorsementStatus, BadgeTone> = { requested: "warning", with_insurer: "info", issued: "success" };
const shown = (label: string, v: string | null) => (v == null || v === "" ? "not set" : label === "Sum insured" && Number.isFinite(Number(v)) ? formatINR(Number(v)) : v);

/** The year's premium with every issued endorsement on top; null when none changed it. */
const premiumNow = (premium: string | null, rows: PolicyCare["endorsements"]) => {
  const moved = rows.reduce((sum, e) => sum + (e.status === "issued" ? e.premiumEffect ?? 0 : 0), 0);
  return premium != null && moved ? Number(premium) + moved : null;
};

export function PolicyEndorsements({ policyId, premium, rows, canWrite }: { policyId: string; premium: string | null; rows: PolicyCare["endorsements"]; canWrite: boolean }) {
  const now = premiumNow(premium, rows);
  return (
    <section className="card-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4">
        <h2 className="section-title">Endorsements</h2>
        {now != null && <p className="ml-auto text-sm text-muted-foreground">Premium after endorsements <span className="font-semibold tabular-nums text-foreground">{formatINR(now)}</span></p>}
        {canWrite && <EndorsementDialog policyId={policyId} />}
      </div>
      {rows.length === 0 ? <div className="px-5 pb-5"><InlineEmpty message="No endorsements on this policy." /></div> : (
        <ul className="divide-y border-t">
          {rows.map(({ change, ...e }) => (
            <li key={e.id} className="flex items-start gap-3 px-5 py-3">
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2 text-sm font-medium">{e.kind} <Badge tone={TONE[e.status]}>{ENDORSEMENT_STATUS_LABEL[e.status]}</Badge></div>
                <div className="text-xs text-muted-foreground">
                  {[e.endorsementNo && `No. ${e.endorsementNo}`, e.endorsementOn && formatDate(e.endorsementOn), e.premiumEffect ? `Premium ${e.premiumEffect > 0 ? "+" : "−"}${formatINR(Math.abs(e.premiumEffect))}` : null].filter(Boolean).join(" · ") || "No number or date yet"}
                </div>
                {change ? <div className="text-xs">{change.label}: {shown(change.label, change.from)} → {shown(change.label, change.to)}</div>
                  : e.newValue && <div className="text-xs">New value: {e.newValue}</div>}
                {e.remarks && <div className="whitespace-pre-line text-xs text-muted-foreground">{e.remarks}</div>}
              </div>
              {canWrite && (
                <div className="flex items-center gap-1">
                  <EndorsementDialog policyId={policyId} endorsement={e} />
                  <DeleteEndorsement policyId={policyId} id={e.id} kind={e.kind} applied={e.applied} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
