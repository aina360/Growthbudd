/**
 * The route: where the client started, where they are today, and each goal as
 * a stop on the road, in date order. Stops are evenly spaced — on a time scale
 * a retirement 20 years out squeezes every nearer goal into one corner — and
 * each stop carries its date. A stop opens its goal. Server-safe (no hooks).
 */
import type { GpsGoal } from "@/lib/client-portal/goal-gps-data";
import { GPS, STATE } from "./look";

const W = 880;
const H = 230;
const ROAD_Y = 128;
const PAD = 70;

const fmtMonth = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });

export function RouteMap({ goals, startedOn, today }: { goals: GpsGoal[]; startedOn: string; today: string }) {
  const sorted = [...goals].sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  const stops = 2 + sorted.length;
  const gap = (W - PAD * 2) / Math.max(1, stops - 1);
  const x = (i: number) => PAD + gap * i;
  // A gentle wave so the road reads as a road, not a chart axis.
  const y = (px: number) => ROAD_Y - 26 * Math.sin(((px - PAD) / (W - PAD * 2)) * Math.PI * 1.6);
  const path = (from: number, to: number) => {
    const pts: string[] = [];
    for (let px = from; px <= to + 0.1; px += 8) pts.push(`${pts.length ? "L" : "M"}${px.toFixed(1)},${y(px).toFixed(1)}`);
    return pts.join(" ");
  };
  const todayX = x(1);

  return (
    <div className="overflow-x-auto -mx-1 px-1">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" style={{ minWidth: 640 }} role="img" aria-label="Your goals as stops on a route">
        <defs>
          <style>{`@keyframes gpsLane{to{stroke-dashoffset:-28}}@keyframes gpsPulse{0%{r:9;opacity:.55}100%{r:22;opacity:0}}.gps-lane{animation:gpsLane 1.6s linear infinite}.gps-pulse{animation:gpsPulse 2s ease-out infinite}@media (prefers-reduced-motion:reduce){.gps-lane,.gps-pulse{animation:none}}`}</style>
        </defs>
        <path d={path(PAD, W - PAD)} fill="none" stroke={GPS.road} strokeWidth={18} strokeLinecap="round" />
        <path d={path(PAD, todayX)} fill="none" stroke={GPS.travelled} strokeWidth={18} strokeLinecap="round" />
        <path d={path(todayX, W - PAD)} fill="none" stroke={GPS.lane} strokeWidth={2} strokeDasharray="10 18" className="gps-lane" opacity={0.8} />

        <Stop x={x(0)} y={y(x(0))} ink={GPS.travelled} title="Started" date={fmtMonth(startedOn)} above={false} />
        <circle cx={todayX} cy={y(todayX)} r={9} fill={GPS.today} className="gps-pulse" />
        <Stop x={todayX} y={y(todayX)} ink={GPS.today} title="You are here" date={fmtMonth(today)} above />

        {sorted.map((g, i) => {
          const px = x(i + 2);
          const last = i === sorted.length - 1;
          return (
            <a key={g.id} href={`/client/goals/${g.id}`} aria-label={`${g.name}: ${STATE[g.state].label}`}>
              <Stop x={px} y={y(px)} ink={STATE[g.state].ink} title={g.name} date={fmtMonth(g.targetDate)} above={i % 2 === 0} anchorEnd={last && sorted.length > 1} pin />
            </a>
          );
        })}
      </svg>
    </div>
  );
}

function Stop({ x, y, ink, title, date, above, anchorEnd, pin }: {
  x: number; y: number; ink: string; title: string; date: string; above: boolean; anchorEnd?: boolean; pin?: boolean;
}) {
  const ty = above ? y - (pin ? 44 : 40) : y + 34;
  const anchor = anchorEnd ? "end" : "middle";
  const tx = anchorEnd ? x + 14 : x;
  const name = title.length > 22 ? `${title.slice(0, 21)}…` : title;
  return (
    <g className={pin ? "cursor-pointer" : undefined}>
      {pin ? (
        <>
          <path d={`M${x},${y - 6} c-9,-12 -14,-17 -14,-24 a14,14 0 1 1 28,0 c0,7 -5,12 -14,24 z`} fill={ink} stroke="#FFFFFF" strokeWidth={2} />
          <circle cx={x} cy={y - 30} r={5} fill="#FFFFFF" />
        </>
      ) : (
        <circle cx={x} cy={y} r={9} fill={ink} stroke="#FFFFFF" strokeWidth={3} />
      )}
      <text x={tx} y={above && pin ? ty - 14 : ty} textAnchor={anchor} fontSize={13} fontWeight={600} fill={GPS.road} style={{ fontFamily: "inherit" }}>{name}</text>
      <text x={tx} y={(above && pin ? ty - 14 : ty) + 16} textAnchor={anchor} fontSize={12} fill={GPS.label} style={{ fontFamily: "inherit" }}>{date}</text>
    </g>
  );
}

/** Progress ring for a goal card. */
export function GoalRing({ pct, ink, size = 56 }: { pct: number; ink: string; size?: number }) {
  const r = size / 2 - 5;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, pct));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden className="shrink-0">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={GPS.grid} strokeWidth={6} />
      <circle
        cx={size / 2} cy={size / 2} r={r} fill="none" stroke={ink} strokeWidth={6} strokeLinecap="round"
        strokeDasharray={`${(c * p) / 100} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" fontSize={13} fontWeight={600} fill={GPS.road} style={{ fontFamily: "inherit" }}>
        {Math.round(p)}%
      </text>
    </svg>
  );
}
