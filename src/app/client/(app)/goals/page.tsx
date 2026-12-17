import Link from "next/link";
import { Card, CardBody } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/common/EmptyState";
import { formatDate } from "@/lib/format";
import { forViewed } from "@/lib/client-portal/context";
import { GOAL_CATEGORY_LABEL, mayEditFor } from "@/lib/client-portal/core";
import { loadGoals } from "@/lib/client-portal/data";
import { GOAL_STATUS, PageTitle, ProgressBar, money } from "@/components/client-portal/bits";
import { NewGoalForm } from "@/components/client-portal/NewGoalForm";

export const dynamic = "force-dynamic";

export default async function ClientGoals() {
  const { goals, canEdit } = await forViewed(async (tx, id, ctx) => ({
    goals: await loadGoals(tx, id),
    canEdit: mayEditFor(ctx.session.investorId, ctx.session.viewing, ctx.session.members.find((m) => m.id === ctx.session.investorId)),
  }));
  return (
    <>
      <PageTitle action={canEdit ? <NewGoalForm /> : undefined}>Goals</PageTitle>
      {goals.length === 0 ? (
        <Card><CardBody><EmptyState title="No goals yet" description="Add a goal, then link the investments that are meant for it to see how close you are." /></CardBody></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {goals.map((g) => {
            const st = GOAL_STATUS[g.status] ?? { label: g.status, tone: "neutral" as const };
            return (
              <Link key={g.id} href={`/client/goals/${g.id}`} className="card-surface p-4 space-y-3 hover:border-primary/40 transition-colors block">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{g.name}</div>
                    <div className="text-2xs text-muted-foreground">{GOAL_CATEGORY_LABEL[g.category] ?? g.category} · by {formatDate(g.targetDate, "monthYear")}</div>
                  </div>
                  <Badge tone={st.tone}>{st.label}</Badge>
                </div>
                <ProgressBar value={g.progressPct} tone={g.status === "behind_track" ? "warning" : g.progressPct >= 100 ? "success" : "primary"} />
                <div className="flex justify-between text-sm">
                  <span className="tabular-nums">{money(g.currentValue)}</span>
                  <span className="text-muted-foreground tabular-nums">of {money(g.targetAmount)} · {Math.round(g.progressPct)}%</span>
                </div>
                {g.linkedCount === 0 && <div className="text-2xs text-warning">No investment linked yet</div>}
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}
