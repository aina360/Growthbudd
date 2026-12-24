/** The portfolio cards the client login's pages share. Server-safe (no hooks). */
import { Children, type ReactNode } from "react";
import { Badge } from "@/components/ui/Badge";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { CHART } from "@/lib/dashboard/chart-palette";
import { formatDate, humanise } from "@/lib/format";
import type { AssetClass } from "@/lib/metrics/asset-class";
import type { ClientSip } from "@/lib/client-portal/data";
import { asOnLabel } from "@/lib/client-portal/core";
import type { Allocation, DayChange, FundTags, Totals, ValueHistory } from "@/lib/client-portal/portfolio-core";
import { Tile, TileRow, money, pct } from "./bits";
import { ValueChart } from "./ValueChart";

/** Cards in one column on a phone, two that fill evenly on a wide screen (a short card leaves no hole). */
export function CardFlow({ children }: { children: ReactNode }) {
  return (
    <div className="-mb-4 md:columns-2 md:gap-4">
      {Children.toArray(children).map((c, i) => <div key={i} className="mb-4 break-inside-avoid">{c}</div>)}
    </div>
  );
}

/** Fixed per class, so a class keeps its colour whatever else is held. */
const CLASS_COLOUR: Record<AssetClass, string> = {
  Equity: CHART.navy, Hybrid: CHART.teal, Debt: CHART.amber, "Solution oriented": CHART.purple,
  Other: CHART.slate, "Category not recorded": "#CBD5E1",
};

/** "+₹5,900 (+0.3%) in 1 day". NAVs come out at night, so never "today". */
function DayChangeLine({ day }: { day: DayChange }) {
  const up = day.amount >= 0;
  return <span className={up ? "text-success" : "text-destructive"}>{up ? "+" : ""}{money(day.amount)} ({pct(day.fraction, 2)}) in 1 day</span>;
}

const join = (...xs: Array<string | null | false>) => xs.filter(Boolean).join(" · ") || undefined;

/** `estimate`: the CRM's cost estimate, used when it covers funds the history does not. */
export function TotalsTiles({ t, day, asOf, estimate = null, children }: { t: Totals; day: DayChange | null; asOf: string | null; estimate?: number | null; children?: ReactNode }) {
  const asOn = asOnLabel(asOf);
  const part = t.known > 0 && t.known < t.funds;
  const estimated = part && estimate != null;
  return (
    <section className="space-y-2">
      <TileRow>
        <Tile label="Current value" value={money(t.value)} sub={!t.funds ? "No holdings on record yet" : t.value == null ? "Prices not available yet" : day ? <DayChangeLine day={day} /> : asOn ? `As on ${asOn}` : undefined} />
        <Tile label="Invested" value={money(estimated ? estimate : t.invested)} sub={join(estimated && "Estimated", day && asOn && `As on ${asOn}`)} />
        <Tile label="Gain" value={money(t.gain)} sub={join(t.fraction != null && pct(t.fraction), Math.abs(t.booked) >= 1 && `booked ${money(t.booked)}`)} tone={t.gain == null ? undefined : t.gain >= 0 ? "up" : "down"} />
        <Tile label="XIRR (yearly return)" value={pct(t.xirr)} sub={t.xirr != null && t.since != null ? `Since ${formatDate(t.since, "monthYear")}` : undefined} />
      </TileRow>
      {part && (
        <p className="text-2xs text-muted-foreground">
          {estimated ? "Gain and XIRR" : "Invested, gain and XIRR"} cover {t.known} of your {t.funds} funds: we do not have every purchase for the rest.
        </p>
      )}
      {children}
    </section>
  );
}

export function ValueHistoryCard({ history }: { history: ValueHistory }) {
  const { funds, value } = history.leftOut;
  return (
    <Card>
      <CardHeader title="Value and what you invested" />
      <CardBody className="space-y-2">
        <ValueChart points={history.points} />
        {funds > 0 && (
          <p className="text-2xs text-muted-foreground">
            {funds} {funds === 1 ? "fund" : "funds"}{value > 0 ? ` worth ${money(value)} today` : ""} left out: we do not have {funds === 1 ? "its" : "their"} full history.
          </p>
        )}
      </CardBody>
    </Card>
  );
}

/** `rows`: what is not a mutual fund, below the split and outside its percentages. */
export function AllocationCard({ split, rows = [] }: { split: Allocation; rows?: Array<{ label: string; amount: number }> }) {
  return (
    <Card>
      <CardHeader title="Where your money is" />
      <CardBody className="space-y-4">
        {split.classes.length > 0 && (
          <>
            <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" aria-hidden>
              {split.classes.map((c) => <div key={c.key} style={{ width: `${c.pct}%`, backgroundColor: CLASS_COLOUR[c.key] }} />)}
            </div>
            <ul className="space-y-2 text-sm">
              {split.classes.map((c) => (
                <li key={c.key} className="flex items-center gap-2">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: CLASS_COLOUR[c.key] }} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{c.label}</span>
                  <span className="tabular-nums">{money(c.value)}</span>
                  <span className="w-12 text-right tabular-nums text-muted-foreground">{c.pct.toFixed(0)}%</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {rows.length > 0 && (
          <ul className={split.classes.length > 0 ? "space-y-2 border-t pt-3 text-sm" : "space-y-2 text-sm"}>
            {rows.map((r) => (
              <li key={r.label} className="flex items-center justify-between gap-3"><span>{r.label}</span><span className="tabular-nums">{money(r.amount)}</span></li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

/** A share-of-the-whole list: by category, by fund house. */
export function ShareCard({ title, rows }: { title: string; rows: Array<{ label: string; value: number; pct: number }> }) {
  return (
    <Card>
      <CardHeader title={title} />
      <CardBody className="space-y-2">
        {rows.map((r) => (
          <div key={r.label} className="space-y-1">
            <div className="flex justify-between gap-3 text-sm"><span className="truncate">{r.label}</span><span className="shrink-0 tabular-nums">{money(r.value)} · {r.pct.toFixed(1)}%</span></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-secondary"><div className="h-full bg-primary" style={{ width: `${r.pct}%` }} /></div>
          </div>
        ))}
      </CardBody>
    </Card>
  );
}

function sipLabel(sips: ClientSip[]): string {
  if (sips.length > 1) return `${sips.length} SIPs · ${money(sips.reduce((s, x) => s + x.monthly, 0))} a month`;
  const [s] = sips;
  return `SIP ${money(s.amount)}${s.frequency === "monthly" ? "" : ` ${humanise(s.frequency).toLowerCase()}`}`;
}

/** SIP running or not, and the goals. "No goal linked" only to a client who uses goals. */
export function FundChips({ tags, hasGoals }: { tags: FundTags<ClientSip>; hasGoals: boolean }): ReactNode {
  if (!tags.sips.length && !hasGoals) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {tags.sips.length > 0 && <Badge tone="success" raw>{sipLabel(tags.sips)}</Badge>}
      {tags.goals.map((g) => <Badge key={g} raw>Goal: {g}</Badge>)}
      {hasGoals && tags.goals.length === 0 && <Badge tone="warning" raw>No goal linked</Badge>}
    </div>
  );
}
