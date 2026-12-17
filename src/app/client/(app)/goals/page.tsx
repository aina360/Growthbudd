import Link from "next/link";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/common/EmptyState";
import { formatDate, formatMoney } from "@/lib/format";
import { forViewed } from "@/lib/client-portal/context";
import { GOAL_CATEGORY_LABEL, mayEditFor } from "@/lib/client-portal/core";
import { loadGoalGps } from "@/lib/client-portal/goal-gps-data";
import { monthLabel, spanLabel } from "@/lib/client-portal/goal-gps";
import { PageTitle, Tile, TileRow, money } from "@/components/client-portal/bits";
import { NewGoalForm } from "@/components/client-portal/NewGoalForm";
import { GoalRing, RouteMap } from "@/components/client-portal/gps/RouteMap";
import { FreeFunds } from "@/components/client-portal/gps/FreeFunds";
import { GPS, STATE, stateBadge } from "@/components/client-portal/gps/look";

export const dynamic = "force-dynamic";

export default async function ClientGoals() {
  const now = new Date();
  const { gps, canEdit } = await forViewed(async (tx, id, ctx) => ({
    gps: await loadGoalGps(tx, id, now),
    canEdit: mayEditFor(ctx.session.investorId, ctx.session.viewing, ctx.session.members.find((m) => m.id === ctx.session.investorId)),
  }));
  const { goals, free, links, nextSip } = gps;
  const today = now.toISOString().slice(0, 10);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

  if (goals.length === 0) {
    return (
      <>
        <PageTitle action={canEdit ? <NewGoalForm /> : undefined}>Goals</PageTitle>
        <Card><CardBody><EmptyState title="No goals yet" description="Add a goal, then link the investments that are meant for it to see when you will get there." /></CardBody></Card>
      </>
    );
  }

  const fine = goals.filter((g) => g.state === "on_track" || g.state === "reached").length;
  const behind = goals.filter((g) => g.state === "behind").length;
  const startedOn = goals.map((g) => g.startedOn).sort()[0];
  const summary = [
    `${goals.length} goal${goals.length === 1 ? "" : "s"}`,
    fine ? `${fine} on track${goals.some((g) => g.state === "reached") ? " or reached" : ""}` : null,
    behind ? `${behind} need${behind === 1 ? "s" : ""} more each month` : null,
  ].filter(Boolean).join(" · ");

  return (
    <>
      <PageTitle action={canEdit ? <NewGoalForm /> : undefined}>Goals</PageTitle>

      <TileRow>
        <Tile label="Saved toward goals" value={money(goals.reduce((s, g) => s + g.value, 0))} />
        <Tile label="Monthly SIPs into goals" value={money(goals.reduce((s, g) => s + g.sip, 0))} />
        <Tile label="On track or reached" value={`${fine} of ${goals.length}`} />
        <Tile
          label={nextSip ? `Next SIP · ${formatDate(nextSip.on, "dayMonth")}` : "Next SIP"}
          value={nextSip ? money(nextSip.amount) : "—"}
          sub={nextSip ? nextSip.scheme : "No active SIP"}
        />
      </TileRow>

      <Card>
        <CardHeader title="Your route" subtitle={summary} />
        <CardBody className="space-y-3">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-2xs text-muted-foreground">
            {(["on_track", "behind", "reached"] as const).map((k) => (
              <span key={k} className="inline-flex items-center gap-1.5"><svg width={10} height={10} aria-hidden><circle cx={5} cy={5} r={5} fill={STATE[k].ink} /></svg>{STATE[k].label}</span>
            ))}
            <span className="inline-flex items-center gap-1.5"><svg width={10} height={10} aria-hidden><circle cx={5} cy={5} r={5} fill={GPS.today} /></svg>Today</span>
          </div>
          <RouteMap goals={goals} startedOn={startedOn} today={today} />
        </CardBody>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {goals.map((g) => {
          const pctNow = g.target > 0 ? (g.value / g.target) * 100 : 0;
          const eta =
            g.state === "reached" ? "Reached — well done"
            : g.etaMonths == null ? "Not reached on this plan"
            : `Arrives ${monthLabel(monthStart, g.etaMonths)}${g.earlyBy == null || g.earlyBy === 0 ? ", on time" : g.earlyBy > 0 ? ` · ${spanLabel(g.earlyBy)} early` : ` · ${spanLabel(g.earlyBy)} late`}`;
          return (
            <Link key={g.id} href={`/client/goals/${g.id}`} className="card-surface p-4 flex gap-4 items-center hover:border-primary/40 transition-colors min-w-0">
              <GoalRing pct={pctNow} ink={STATE[g.state].ink} />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold truncate">{g.name}</div>
                  <Badge tone={g.onHold ? "neutral" : STATE[g.state].tone} raw>{g.onHold ? "On hold" : stateBadge(g.state, g.shortPerMonth, (n) => formatMoney(n, { scale: "full" }))}</Badge>
                </div>
                <div className="text-2xs text-muted-foreground">{GOAL_CATEGORY_LABEL[g.category] ?? g.category} · by {formatDate(g.targetDate, "monthYear")}</div>
                <div className="text-sm tabular-nums">{money(g.value)} <span className="text-muted-foreground">of {money(g.target)}</span></div>
                <div className="text-2xs text-muted-foreground">{g.funds.length === 0 || g.state === "not_started" ? "No investment linked yet" : eta}</div>
              </div>
            </Link>
          );
        })}
      </div>

      {free.length > 0 && (
        <Card>
          <CardHeader title="Not linked to a goal" subtitle={canEdit ? "Link an investment to the goal it is meant for." : undefined} />
          <CardBody>
            <FreeFunds free={free} goals={goals.map((g) => ({ id: g.id, name: g.name }))} links={links} canEdit={canEdit} />
          </CardBody>
        </Card>
      )}

      <p className="text-2xs text-muted-foreground">
        Projections use the assumed yearly return on each goal and are not guaranteed. Values use your latest statement balances.
      </p>
    </>
  );
}
