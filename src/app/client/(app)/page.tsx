import Link from "next/link";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/button-class";
import { InlineEmpty } from "@/components/common/EmptyState";
import { formatDate, formatMoney } from "@/lib/format";
import { forViewed } from "@/lib/client-portal/context";
import { asOnLabel } from "@/lib/client-portal/core";
import { loadFds, loadPolicies, loadProfile, loadRequests, loadSips, loadValuation } from "@/lib/client-portal/data";
import { PageTitle, ProgressBar, Tile, TileRow, money, pct } from "@/components/client-portal/bits";
import { loadGoalGps } from "@/lib/client-portal/goal-gps-data";
import { STATE, stateBadge } from "@/components/client-portal/gps/look";

export const dynamic = "force-dynamic";

const OPEN = new Set(["open", "in_progress", "waiting_customer", "escalated", "new"]);

export default async function ClientHome() {
  const d = await forViewed(async (tx, id, ctx) => {
    // One transaction runs one query at a time: sequential, never Promise.all.
    const profile = await loadProfile(tx, id);
    const v = await loadValuation(tx, id);
    const sips = await loadSips(tx, id);
    const goals = (await loadGoalGps(tx, id)).goals;
    const policies = await loadPolicies(tx, id);
    const fds = await loadFds(tx, id);
    const requests = await loadRequests(tx, id);
    return { profile, v, sips, goals, policies, fds, requests, self: ctx.session.viewing.id === ctx.session.investorId };
  });
  const { profile, v, sips, goals, policies, fds, requests } = d;
  const asOn = asOnLabel(v.asOf);
  // A null is not a zero: with nothing on record the value is unknown, not ₹0.
  const held = v.dataQuality.openHoldings > 0;
  const priced = v.dataQuality.pricedHoldings > 0;
  const activeSips = sips.filter((s) => s.status === "active");
  const sipMonthly = activeSips.reduce((s, x) => s + x.monthly, 0);
  const soon = (iso: string | null, days: number) => !!iso && Date.parse(iso) - Date.now() < days * 86_400_000 && Date.parse(iso) >= Date.now() - 86_400_000;
  const dues = [
    ...policies.filter((p) => soon(p.nextDue, 45)).map((p) => ({ key: `p${p.id}`, what: `Premium · ${p.insurer ?? p.planName ?? "Policy"}`, on: p.nextDue!, amount: p.premium })),
    ...fds.filter((f) => f.status === "active" && soon(f.maturityDate, 45)).map((f) => ({ key: `f${f.id}`, what: `FD matures · ${f.issuer}`, on: f.maturityDate!, amount: f.maturityAmount ?? f.principal })),
  ].sort((a, b) => a.on.localeCompare(b.on));
  const openRequests = requests.filter((r) => OPEN.has(r.status)).length;
  const firstName = (profile?.name ?? "").split(/\s+/)[0];

  return (
    <>
      <PageTitle>{d.self ? `Hello, ${firstName}` : profile?.name}</PageTitle>

      <section className="space-y-2">
        <TileRow>
          <Tile label="Current value" value={priced ? money(v.currentValue) : "—"} sub={!held ? "No holdings on record yet" : !priced ? "Prices not available yet" : asOn ? `As on ${asOn}` : undefined} />
          <Tile label="Invested" value={held ? money(v.investedNet ?? v.investedEstimate) : "—"} sub={v.investedNet == null && v.investedEstimate != null ? "Estimated" : undefined} />
          <Tile label="Gain" value={priced ? money(v.gain) : "—"} sub={priced ? pct(v.absoluteReturn) : undefined} tone={!priced || v.gain == null ? undefined : v.gain >= 0 ? "up" : "down"} />
          <Tile label="XIRR (yearly return)" value={priced ? pct(v.xirr ?? v.xirrPartial) : "—"} sub={v.xirr == null && v.xirrPartial != null ? "On holdings with full history" : undefined} />
        </TileRow>
        <p className="text-2xs text-muted-foreground">
          Mutual funds valued at the latest AMFI NAV on the units in your registrar (CAMS / KFintech) statements. A purchase made in the last few days may not show yet.
        </p>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader title="SIPs" action={<Link href="/client/investments#sips" className="text-sm text-primary hover:underline">All</Link>} />
          <CardBody>
            {activeSips.length === 0 ? <InlineEmpty message="No active SIP." /> : (
              <div className="space-y-2">
                <div className="text-sm text-muted-foreground">{activeSips.length} active · {money(sipMonthly)} a month</div>
                <ul className="divide-y">
                  {activeSips.slice(0, 5).map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                      <span className="min-w-0 truncate">{s.schemeName}</span>
                      <span className="shrink-0 text-right tabular-nums">{money(s.amount)}<span className="block text-2xs text-muted-foreground">{s.nextOn ? `Next ${formatDate(s.nextOn, "dayMonth")}` : s.frequency}</span></span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Goals" action={<Link href="/client/goals" className="text-sm text-primary hover:underline">Open</Link>} />
          <CardBody>
            {goals.length === 0 ? <InlineEmpty message="No goal yet." action={{ href: "/client/goals", label: "Add a goal" }} /> : (
              <ul className="space-y-3">
                {goals.slice(0, 4).map((g) => {
                  // The Goals page's live verdict, so the two pages never disagree.
                  const progress = g.target > 0 ? (g.value / g.target) * 100 : 0;
                  return (
                    <li key={g.id} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <Link href={`/client/goals/${g.id}`} className="font-medium hover:underline truncate">{g.name}</Link>
                        <Badge tone={g.onHold ? "neutral" : STATE[g.state].tone} raw>{g.onHold ? "On hold" : stateBadge(g.state, g.shortPerMonth, (n) => formatMoney(n, { scale: "full" }))}</Badge>
                      </div>
                      <ProgressBar value={progress} tone={g.state === "behind" ? "warning" : g.state === "reached" || g.state === "on_track" ? "success" : "primary"} />
                      <div className="text-2xs text-muted-foreground">{money(g.value)} of {money(g.target)} · by {formatDate(g.targetDate, "monthYear")}</div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardBody>
        </Card>

        {profile?.rm && (
          <Card>
            <CardHeader title="Your relationship manager" />
            <CardBody className="space-y-3">
              <div className="flex items-center gap-3">
                {profile.rm.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={profile.rm.avatarUrl} alt="" className="size-11 rounded-full object-cover" />
                ) : (
                  <div className="grid size-11 place-items-center rounded-full bg-secondary font-semibold">{profile.rm.name.slice(0, 1)}</div>
                )}
                <div className="min-w-0">
                  <div className="font-medium">{profile.rm.name}</div>
                  {profile.nextReviewAt && <div className="text-2xs text-muted-foreground">Next review {formatDate(profile.nextReviewAt, "monthYear")}</div>}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {profile.rm.phone && <a className={buttonClass("secondary", "sm")} href={`tel:${profile.rm.phone}`}>Call</a>}
                {profile.rm.phone && <a className={buttonClass("secondary", "sm")} href={`https://wa.me/${profile.rm.phone.replace(/\D/g, "").replace(/^(\d{10})$/, "91$1")}`} target="_blank" rel="noreferrer">WhatsApp</a>}
                {profile.rm.email && <a className={buttonClass("secondary", "sm")} href={`mailto:${profile.rm.email}`}>Email</a>}
              </div>
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader title="Coming up" />
          <CardBody>
            {dues.length === 0 && openRequests === 0 ? <InlineEmpty message="Nothing due in the next 45 days." /> : (
              <ul className="divide-y text-sm">
                {dues.map((x) => (
                  <li key={x.key} className="flex items-center justify-between gap-3 py-2">
                    <span className="min-w-0 truncate">{x.what}</span>
                    <span className="shrink-0 text-right tabular-nums">{formatDate(x.on)}<span className="block text-2xs text-muted-foreground">{money(x.amount)}</span></span>
                  </li>
                ))}
                {openRequests > 0 && (
                  <li className="flex items-center justify-between gap-3 py-2">
                    <span>Open requests</span>
                    <Link href="/client/requests" className="text-primary hover:underline">{openRequests}</Link>
                  </li>
                )}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
    </>
  );
}
