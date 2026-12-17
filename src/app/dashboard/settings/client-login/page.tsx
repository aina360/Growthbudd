import { KeyRound } from "lucide-react";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { EmptyState } from "@/components/common/EmptyState";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { loadClientFirm } from "@/lib/client-portal/firm";
import { clientLoginAdoption, firmLoginLink } from "@/lib/client-portal/staff";
import { ClientLoginSettings } from "@/components/client-portal/staff/ClientLoginSettings";
import { ClientNseOrdersSettings } from "@/components/client-portal/staff/ClientNseOrdersSettings";
import { loadClientNseSettings } from "@/lib/client-portal/nse";
import { getNseOrderSettings } from "@/lib/kyc/credentials";

export const dynamic = "force-dynamic";

/** Settings → Client login: the firm's switch, its link, and who uses it. */
export default async function ClientLoginSettingsPage() {
  const session = await requireSession();
  if (!can(session.roles, "settings.users", session.permissions)) {
    return (
      <div className="mt-6">
        <EmptyState icon={KeyRound} title="Only an administrator can change the client login" description="Ask the firm owner to switch it on or off." primary={{ href: "/dashboard/settings", label: "Back to settings" }} />
      </div>
    );
  }
  const d = await withTenant(session.tenantId, async (tx) => ({
    firm: await loadClientFirm(tx, session.tenantId),
    link: await firmLoginLink(tx, session.tenantId),
    adoption: await clientLoginAdoption(tx, session.tenantId),
    nse: await loadClientNseSettings(tx, session.tenantId),
    nseConnected: !!(await getNseOrderSettings(tx, session.tenantId)),
  }));
  const t = d.adoption.total;
  const cell = (n: number, of: number) => (of > 0 ? `${n.toLocaleString("en-IN")} · ${Math.round((n / of) * 100)}%` : n.toLocaleString("en-IN"));
  return (
    <div className="max-w-4xl space-y-6">
      <PageHeaderCard title="Client login" breadcrumb={[{ label: "Settings", href: "/dashboard/settings" }, { label: "Client login" }]} />
      <ClientLoginSettings enabled={!!d.firm?.enabled} link={d.link} />
      {d.firm?.enabled && <ClientNseOrdersSettings initial={d.nse} nseConnected={d.nseConnected} />}
      <Card>
        <CardHeader title="Who uses it" subtitle="Live clients by relationship manager." />
        <CardBody padded={false}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr><th className="text-left">RM</th><th className="text-right">Clients</th><th className="text-right">Mobile or email on file</th><th className="text-right">Invited</th><th className="text-right">Ever signed in</th><th className="text-right">Last 30 days</th></tr>
              </thead>
              <tbody>
                {d.adoption.rows.map((r) => (
                  <tr key={r.rmId ?? "none"}>
                    <td>{r.rmName}</td>
                    <td className="text-right tabular-nums">{r.clients.toLocaleString("en-IN")}</td>
                    <td className="text-right tabular-nums">{cell(r.reachable, r.clients)}</td>
                    <td className="text-right tabular-nums">{cell(r.invited, r.clients)}</td>
                    <td className="text-right tabular-nums">{cell(r.everIn, r.clients)}</td>
                    <td className="text-right tabular-nums">{cell(r.in30, r.clients)}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td>All</td>
                  <td className="text-right tabular-nums">{t.clients.toLocaleString("en-IN")}</td>
                  <td className="text-right tabular-nums">{cell(t.reachable, t.clients)}</td>
                  <td className="text-right tabular-nums">{cell(t.invited, t.clients)}</td>
                  <td className="text-right tabular-nums">{cell(t.everIn, t.clients)}</td>
                  <td className="text-right tabular-nums">{cell(t.in30, t.clients)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
