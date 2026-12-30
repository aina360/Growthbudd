/**
 * §3 claims requiring attention · §40 management escalation centre. Each card opens the worklist focused on its claims.
 */

import Link from "next/link";
import { AlertTriangle, Siren } from "lucide-react";
import type { AttentionCard } from "@/lib/dashboard/claims/analysis";
import type { WorklistFocus } from "@/lib/dashboard/claims/params";
import { balancedColumns, Section } from "@/components/dashboards/my/Shared";
import { formatCount, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Names } from "./parts";

function ownerLine(owners: Array<string | null>, n: Names): string | null {
  // Nothing to add when every claim lacks an owner — "Claims without an owner" already says so.
  if (!owners.length || owners.every((o) => o === null)) return null;
  const name = (id: string | null) => (id ? n.user[id] ?? "Former user" : "Owner missing");
  return owners.length === 1 ? name(owners[0]) : `${name(owners[0])} and ${owners.length - 1} other${owners.length === 2 ? "" : "s"}`;
}

export function CardGrid({ cards, names, focusHref }: { cards: AttentionCard[]; names: Names; focusHref: (k: WorklistFocus) => string }) {
  return (
    <div className="dash-stats" style={{ ["--cols-sm" as string]: 2, ["--cols-lg" as string]: balancedColumns(cards.length, 4) }}>
      {cards.map((c) => (
        <Link key={`${c.key}-${c.label}`} href={focusHref(c.key)} title={c.hint}
          className={cn("block rounded-lg border p-3 transition-colors hover:border-primary/40 hover:bg-accent",
            c.tone === "bad" ? "border-destructive/30 bg-destructive/5" : c.tone === "warn" ? "border-warning/50 bg-warning/5" : "border-transparent bg-secondary/70")}>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-medium text-foreground">{c.label}</span>
            <span className={cn("text-xl font-semibold tabular-nums", c.tone === "bad" ? "text-destructive" : c.tone === "warn" ? "text-warning-foreground" : "text-foreground")}>{formatCount(c.n)}</span>
          </div>
          <div className="mt-1 space-y-0.5 text-2xs text-muted-foreground">
            {c.amount != null && <div>{formatMoney(c.amount)} claimed</div>}
            {c.n > 0 && c.oldest != null && <div>Oldest {formatCount(c.oldest)} days open</div>}
            {c.n > 0 && ownerLine(c.owners, names) && <div>Owner: {ownerLine(c.owners, names)}</div>}
            {c.n === 0 && <div>None today.</div>}
            {c.hint && c.n > 0 && <div>{c.hint}</div>}
          </div>
        </Link>
      ))}
    </div>
  );
}

export function AttentionPanel({ cards, names, focusHref }: {
  cards: AttentionCard[]; names: Names; focusHref: (k: WorklistFocus) => string;
}) {
  return (
    <Section title="Claims requiring attention" subtitle="What needs someone today." icon={<AlertTriangle className="size-4" />}
      note="Approved-but-unpaid claims are not shown: the CRM has no approval step. Insurer and TPA queries are one card — the claim does not record which it is.">
      <CardGrid cards={cards} names={names} focusHref={focusHref} />
    </Section>
  );
}

export function EscalationCentre({ cards, names, focusHref }: { cards: AttentionCard[]; names: Names; focusHref: (k: WorklistFocus) => string }) {
  return (
    <Section title="Management escalation centre" subtitle="Claims a manager has to step into." icon={<Siren className="size-4" />}
      note="Thresholds are the firm's own, set at Settings → Dashboard thresholds. The CRM has no approval step, so approved-but-unsettled claims cannot be listed.">
      <CardGrid cards={cards} names={names} focusHref={focusHref} />
    </Section>
  );
}
