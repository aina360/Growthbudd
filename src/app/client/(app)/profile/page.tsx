import Link from "next/link";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { formatDate, humanise } from "@/lib/format";
import { clientTypeLabel } from "@/lib/investors/client-types";
import { privacyNoticePath } from "@/lib/privacy/notice";
import { forViewed } from "@/lib/client-portal/context";
import { familyHeadOf, loadFamilyMembers } from "@/lib/client-portal/family";
import { loadProfile, maskPan } from "@/lib/client-portal/data";
import { PageTitle } from "@/components/client-portal/bits";
import { FamilyShareToggle, PrivacyRequestForm } from "@/components/client-portal/ClientForms";

export const dynamic = "force-dynamic";

const RISK: Record<string, string> = { conservative: "Conservative", moderate: "Moderate", aggressive: "Aggressive", very_aggressive: "Very aggressive" };

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  );
}

export default async function ClientProfile() {
  const d = await forViewed(async (tx, id, ctx) => {
    const self = ctx.session.viewing.id === ctx.session.investorId;
    const p = await loadProfile(tx, id);
    const head = self ? await familyHeadOf(tx, ctx.session.tenantId, id) : null;
    const family = self ? await loadFamilyMembers(tx, ctx.session.tenantId, id) : [];
    return { p, head, family, self, tenantId: ctx.session.tenantId, selfMember: ctx.session.members[0] };
  });
  const { p, head, family, self } = d;
  if (!p) return null;
  const me = family.find((m) => m.id === p.id);
  const adultMembers = family.filter((m) => m.id !== p.id && !m.isMinor);

  return (
    <>
      <PageTitle>Profile</PageTitle>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader title="Details on record" />
          <CardBody className="divide-y pt-0">
            <Item label="Name">{p.name}</Item>
            <Item label="Client type">{clientTypeLabel(p.clientType)}</Item>
            <Item label="PAN">{maskPan(p.pan) ?? "—"}</Item>
            <Item label="Mobile">{p.phone ?? "—"}</Item>
            <Item label="Email">{p.email ?? "—"}</Item>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Compliance status" />
          <CardBody className="divide-y pt-0">
            <Item label="KYC">{p.kycDone ? <Badge tone="success">Verified</Badge> : <Badge tone="warning">{p.kycStatus ? humanise(p.kycStatus) : "Not on record"}</Badge>}</Item>
            <Item label="Nominee">
              {p.nominee === "on_file" ? <Badge tone="success">On file</Badge>
                : p.nominee === "opted_out" ? <Badge tone="neutral">Opted out</Badge>
                : p.nominee === "not_applicable" ? <span className="text-muted-foreground">Not applicable</span>
                : <Badge tone="warning">Not on record</Badge>}
            </Item>
            <Item label="Risk profile">
              {p.riskProfile ? (
                <span>{RISK[p.riskProfile] ?? humanise(p.riskProfile)}{p.riskProvisional ? <span className="text-2xs text-muted-foreground"> · to be confirmed</span> : null}</span>
              ) : <span className="text-muted-foreground">Not done yet</span>}
            </Item>
            {p.riskSignedAt && <Item label="Risk profile signed">{formatDate(p.riskSignedAt)}</Item>}
            {p.riskReviewOn && <Item label="Risk profile review">{formatDate(p.riskReviewOn)}</Item>}
          </CardBody>
        </Card>
      </div>
      <p className="text-2xs text-muted-foreground -mt-2">
        Something wrong? <Link href="/client/requests" className="text-primary hover:underline">Raise a request</Link> and we will get it corrected with the fund house.
      </p>

      {self && head && me && !me.isMinor && (
        <Card>
          <CardHeader title="Family" />
          <CardBody><FamilyShareToggle headName={head.name} shared={me.sharedWithHead} /></CardBody>
        </Card>
      )}
      {self && me?.isHead && adultMembers.length > 0 && (
        <Card>
          <CardHeader title="Family" subtitle="An adult member shows here once they share from their own login." />
          <CardBody className="divide-y pt-0">
            {adultMembers.map((m) => (
              <Item key={m.id} label={m.name}>{m.sharedWithHead ? <Badge tone="success">Shared with you</Badge> : <span className="text-muted-foreground">Not shared</span>}</Item>
            ))}
          </CardBody>
        </Card>
      )}

      {self && (
        <Card>
          <CardHeader title="Your data" action={<Link href={privacyNoticePath(d.tenantId)} className="text-sm text-primary hover:underline">Privacy notice</Link>} />
          <CardBody><PrivacyRequestForm /></CardBody>
        </Card>
      )}
    </>
  );
}
