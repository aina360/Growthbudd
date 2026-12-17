import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/button-class";
import { DownloadButton } from "@/components/common/SecureLinkButtons";
import { formatDate } from "@/lib/format";
import { forViewed } from "@/lib/client-portal/context";
import { GOAL_CATEGORY_LABEL, mayEditFor } from "@/lib/client-portal/core";
import { loadGoalLinkTargets, loadGoals } from "@/lib/client-portal/data";
import { GOAL_STATUS, PageTitle, ProgressBar, Tile, TileRow, money } from "@/components/client-portal/bits";
import { GoalLinks } from "@/components/client-portal/GoalLinks";

export const dynamic = "force-dynamic";

export default async function ClientGoal({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await forViewed(async (tx, investorId, ctx) => {
    const goal = (await loadGoals(tx, investorId)).find((g) => g.id === id);
    if (!goal) return null;
    return {
      goal,
      targets: await loadGoalLinkTargets(tx, investorId, id),
      canEdit: mayEditFor(ctx.session.investorId, ctx.session.viewing, ctx.session.members.find((m) => m.id === ctx.session.investorId)),
    };
  });
  if (!d) notFound();
  const { goal: g, targets, canEdit } = d;
  const st = GOAL_STATUS[g.status] ?? { label: g.status, tone: "neutral" as const };
  const extra = g.requiredMonthlySip != null ? Math.max(0, g.requiredMonthlySip - (g.existingMonthlySip ?? 0)) : null;

  return (
    <>
      <div className="text-sm"><Link href="/client/goals" className="text-primary hover:underline">Goals</Link></div>
      <PageTitle action={<DownloadButton url={`/api/client/reports/goal/${g.id}?download=1`} className={buttonClass("secondary", "sm")}>Download PDF</DownloadButton>}>
        <span className="mr-2">{g.name}</span><Badge tone={st.tone}>{st.label}</Badge>
      </PageTitle>
      <p className="text-sm text-muted-foreground -mt-4">{GOAL_CATEGORY_LABEL[g.category] ?? g.category} · by {formatDate(g.targetDate, "monthYear")}</p>

      <Card>
        <CardBody className="pt-5 space-y-2">
          <ProgressBar value={g.progressPct} tone={g.status === "behind_track" ? "warning" : g.progressPct >= 100 ? "success" : "primary"} />
          <div className="flex justify-between text-sm"><span className="tabular-nums font-medium">{money(g.currentValue)}</span><span className="text-muted-foreground">{Math.round(g.progressPct)}% of {money(g.targetAmount)}</span></div>
        </CardBody>
      </Card>

      <TileRow>
        <Tile label="Needed then" value={money(g.targetAmount)} sub={g.presentTarget ? `${money(g.presentTarget)} today` : undefined} />
        <Tile label="Shortfall" value={money(g.gapAmount)} tone={g.gapAmount != null && g.gapAmount > 0 ? "down" : undefined} />
        <Tile label="Monthly SIP linked" value={money(g.existingMonthlySip)} />
        <Tile label="Monthly needed" value={money(g.requiredMonthlySip)} sub={extra != null && extra > 0 ? `${money(extra)} more a month` : extra === 0 ? "You are covered" : undefined} />
      </TileRow>
      <p className="text-2xs text-muted-foreground">
        Illustration only, not a promise: assumes {g.expectedReturn ?? 12}% a year return{g.inflationPct != null ? ` and ${g.inflationPct}% inflation` : ""}. Values use your latest statement balances. Talk to your relationship manager before changing anything.
      </p>

      <Card>
        <CardHeader title="Investments for this goal" subtitle={canEdit ? "Tick what is meant for this goal and how much of it." : undefined} />
        <CardBody>
          <GoalLinks goalId={g.id} targets={targets} canEdit={canEdit} />
        </CardBody>
      </Card>
    </>
  );
}
