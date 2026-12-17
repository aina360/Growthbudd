import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/button-class";
import { DownloadButton } from "@/components/common/SecureLinkButtons";
import { formatDate, formatMoney } from "@/lib/format";
import { forViewed } from "@/lib/client-portal/context";
import { GOAL_CATEGORY_LABEL, mayEditFor } from "@/lib/client-portal/core";
import { loadGoalLinkTargets, loadProfile } from "@/lib/client-portal/data";
import { loadGoalGps } from "@/lib/client-portal/goal-gps-data";
import { monthLabel, spanLabel } from "@/lib/client-portal/goal-gps";
import { PageTitle, Tile, TileRow, money } from "@/components/client-portal/bits";
import { GoalLinks } from "@/components/client-portal/GoalLinks";
import { GoalWhatIf } from "@/components/client-portal/gps/GoalWhatIf";
import { STATE, stateBadge } from "@/components/client-portal/gps/look";

export const dynamic = "force-dynamic";

const MILESTONES = [25, 50, 75, 100];

export default async function ClientGoal({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const now = new Date();
  const d = await forViewed(async (tx, investorId, ctx) => {
    const goal = (await loadGoalGps(tx, investorId, now)).goals.find((g) => g.id === id);
    if (!goal) return null;
    const profile = await loadProfile(tx, investorId);
    return {
      goal,
      rmName: profile?.rm?.name ?? null,
      targets: await loadGoalLinkTargets(tx, investorId, id),
      canEdit: mayEditFor(ctx.session.investorId, ctx.session.viewing, ctx.session.members.find((m) => m.id === ctx.session.investorId)),
    };
  });
  if (!d) notFound();
  const { goal: g, targets, canEdit, rmName } = d;
  const st = STATE[g.state];
  const pctNow = g.target > 0 ? Math.min(100, (g.value / g.target) * 100) : 0;
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const arrives =
    g.state === "reached" ? "Reached"
    : g.etaMonths == null ? "Not on this plan"
    : monthLabel(monthStart, g.etaMonths);
  const arrivesSub =
    g.state === "reached" || g.etaMonths == null ? undefined
    : g.earlyBy == null || g.earlyBy === 0 ? "Right on time"
    : g.earlyBy > 0 ? `${spanLabel(g.earlyBy)} early` : `${spanLabel(g.earlyBy)} late`;

  return (
    <>
      <div className="text-sm"><Link href="/client/goals" className="text-primary hover:underline">Goals</Link></div>
      <PageTitle action={<DownloadButton url={`/api/client/reports/goal/${g.id}?download=1`} className={buttonClass("secondary", "sm")}>Goal report</DownloadButton>}>
        <span className="mr-2">{g.name}</span>
        <Badge tone={g.onHold ? "neutral" : st.tone} raw>{g.onHold ? "On hold" : stateBadge(g.state, g.shortPerMonth, (n) => formatMoney(n, { scale: "full" }))}</Badge>
      </PageTitle>
      <p className="text-sm text-muted-foreground -mt-4">{GOAL_CATEGORY_LABEL[g.category] ?? g.category} · by {formatDate(g.targetDate, "monthYear")}</p>

      <TileRow>
        <Tile label="Target" value={money(g.target)} sub={`By ${formatDate(g.targetDate, "monthYear")}`} />
        <Tile label="Saved so far" value={money(g.value)} sub={`${Math.round(pctNow)}% of the target`} />
        <Tile label="You arrive" value={arrives} sub={arrivesSub} tone={g.earlyBy != null && g.earlyBy < 0 ? "down" : undefined} />
        <Tile
          label="Monthly SIP"
          value={money(g.sip)}
          sub={g.state === "behind" && g.shortPerMonth > 0 ? `${formatMoney(g.sipNeeded, { scale: "full" })} gets there on time` : g.state === "on_track" ? "Enough to get there" : undefined}
        />
      </TileRow>

      <Card>
        <CardBody className="pt-5 space-y-2">
          <div className="relative h-3 rounded-full bg-secondary" role="progressbar" aria-valuenow={Math.round(pctNow)} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full" style={{ width: `${pctNow}%`, background: st.ink }} />
            {MILESTONES.slice(0, -1).map((m) => (
              <span key={m} className="absolute top-0 h-full w-0.5 bg-card" style={{ left: `${m}%` }} aria-hidden />
            ))}
          </div>
          <div className="grid grid-cols-4 text-2xs text-muted-foreground">
            {MILESTONES.map((m) => (
              <span key={m} className={pctNow >= m ? "text-right font-medium text-foreground" : "text-right"}>
                {pctNow >= m ? "✓ " : ""}{m}%
              </span>
            ))}
          </div>
        </CardBody>
      </Card>

      {g.state !== "reached" && g.monthsLeft > 0 && (
        <Card>
          <CardHeader title="What if" subtitle="Try a different SIP or return and see when you arrive." />
          <CardBody>
            <GoalWhatIf
              goal={{ id: g.id, name: g.name, target: g.target, targetDate: g.targetDate, value: g.value, sip: g.sip, ratePct: g.ratePct, monthsLeft: g.monthsLeft, sipNeeded: g.sipNeeded, state: g.state }}
              rmName={rmName} canRequest={canEdit} today={now.toISOString().slice(0, 10)}
            />
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader title="Fuelled by" subtitle={canEdit ? "Tick what is meant for this goal and how much of it." : undefined} />
        <CardBody>
          <GoalLinks goalId={g.id} targets={targets} canEdit={canEdit} />
        </CardBody>
      </Card>

      <p className="text-2xs text-muted-foreground">
        Illustration only, not a promise: assumes {Math.round(g.ratePct * 10) / 10}% a year. Values use your latest statement balances. A change to your SIP is made only on a request you confirm with your relationship manager.
      </p>
    </>
  );
}
