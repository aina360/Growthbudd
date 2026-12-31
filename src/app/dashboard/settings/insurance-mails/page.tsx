import { notFound } from "next/navigation";
import { MailCheck } from "lucide-react";
import { can } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { EmptyState } from "@/components/common/EmptyState";
import { Card, CardHeader } from "@/components/ui/Card";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { MAIL_GROUPS, SCREEN_MAILS } from "@/lib/insurance/mails/core";
import { asPerson, loadMailPage, mailsEnabled } from "@/lib/insurance/mails/service";
import { InsuranceMailsForm } from "./InsuranceMailsForm";

export const dynamic = "force-dynamic";

/** Settings → Insurance mails: what the CRM sends by itself, each with its switch (flag "insuranceMails"). */
export default async function InsuranceMailsPage() {
  const session = await requireSession();
  if (!(await mailsEnabled(session))) notFound();
  if (!can(session.roles, "settings.dashboard", session.permissions)) {
    return (
      <div className="mt-6">
        <EmptyState icon={MailCheck} title="Only an administrator can change the insurance mails" description="Ask the firm owner if a mail should be switched on or off." primary={{ href: "/dashboard/settings", label: "Back to settings" }} />
      </div>
    );
  }
  const { state, people, settings, alsoBy } = await asPerson(session, (tx) => loadMailPage(tx, session.tenantId));
  return (
    <div className="space-y-5 max-w-5xl">
      <PageHeaderCard title={<><MailCheck className="size-6 text-muted-foreground" /> Insurance mails</>} />
      <InsuranceMailsForm
        key={JSON.stringify(settings)}
        groups={MAIL_GROUPS.map((g) => ({ title: g.title, items: g.items.map((m) => ({ ...m, ...state(m.key) })) }))}
        people={people} settings={settings} alsoBy={alsoBy}
      />
      <Card>
        <CardHeader title="Sent from other screens" />
        <div className="grid gap-x-10 gap-y-5 px-5 pb-5 text-sm md:grid-cols-2">
          {SCREEN_MAILS.map((g) => (
            <section key={g.title}>
              <h3 className="mb-1.5 font-medium">{g.title}</h3>
              <ul className="space-y-1.5">
                {g.items.map((m) => <li key={m.label}>{m.label} <span className="text-muted-foreground">to the {m.to} · {m.when}</span></li>)}
              </ul>
            </section>
          ))}
        </div>
      </Card>
    </div>
  );
}
