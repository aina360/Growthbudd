/**
 * The four headline tiles on the client page (Design B, 2026-12-16): Current
 * AUM, SIP book, Last contact and Next review — with what is next under it.
 *
 * A missing figure is "—" with the reason, never ₹0 (a blank AUM is a record
 * gap, not a client with nothing). A tile whose field the firm has switched
 * off is left out and the others share the row. Server component, streamed in
 * its own Suspense; loads through lib/investors/summary and last-next.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { withTenant } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { loadClientSummary } from "@/lib/investors/summary";
import { lastKindLabel, loadLastNext } from "@/lib/investors/last-next";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

/** "13 Dec" this year, "13 Dec 2025" otherwise. */
export function day(iso: string): string {
  const d = new Date(iso);
  return formatDate(d).slice(-4) === formatDate(new Date()).slice(-4) ? formatDate(d, "dayMonth") : formatDate(d);
}

function ago(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 60) return `${days} days ago`;
  const months = Math.round(days / 30.4);
  return months < 24 ? `${months} months ago` : `${Math.floor(days / 365)} years ago`;
}

/** India calendar day, for "is the review late". */
const istDay = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

export function Tile({ label, value, sub, href, empty, tone }: {
  label: string; value: ReactNode; sub?: ReactNode; href?: string; empty?: boolean; tone?: "danger" | "warning";
}) {
  const body = (
    <>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div
        className={cn(
          "mt-1 truncate text-lg font-semibold tabular-nums",
          empty && "text-muted-foreground",
          tone === "danger" && "text-destructive",
          tone === "warning" && "text-warning-foreground",
        )}
      >
        {value}
      </div>
      {sub && <div className="mt-0.5 truncate text-xs text-muted-foreground">{sub}</div>}
    </>
  );
  return href ? (
    <a href={href} className="card-surface block min-w-0 px-4 py-3 transition-colors hover:bg-secondary/50">{body}</a>
  ) : (
    <div className="card-surface min-w-0 px-4 py-3">{body}</div>
  );
}

export const tileGrid = (tiles: number) => cn("grid grid-cols-2 gap-3", tiles === 4 ? "lg:grid-cols-4" : tiles === 3 ? "md:grid-cols-3" : "");

export async function ClientHeadlineTiles({
  session, investorId, show,
}: {
  session: Pick<SessionUser, "tenantId" | "userId" | "branchId" | "roles">;
  investorId: string;
  show: { aum: boolean; sip: boolean };
}) {
  const [s, ln] = await withTenant(
    session.tenantId,
    (tx) => Promise.all([loadClientSummary(tx, session.tenantId, investorId), loadLastNext(tx, session.tenantId, investorId)]),
    { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles },
  );
  if (!s) return null;

  const reviewLate = s.nextReview != null && istDay(new Date(s.nextReview)) < istDay(new Date());
  const oldContact = ln.last ? Date.now() - new Date(ln.last.at).getTime() > 90 * 86_400_000 : false;
  const next = ln.next ? (
    <Link href={ln.next.href} className="hover:text-primary hover:underline">
      Next: {ln.next.title}, {day(ln.next.at)}
    </Link>
  ) : null;

  const tiles: ReactNode[] = [];
  if (show.aum) {
    tiles.push(
      <Tile key="aum" label="Current AUM" href="#rel-folios"
        value={s.aum > 0 ? formatMoney(s.aum) : "—"} empty={!(s.aum > 0)}
        sub={s.aum > 0 ? undefined : "No valuation yet"} />,
    );
  }
  if (show.sip) {
    tiles.push(
      <Tile key="sip" label="SIP book" href="#rel-sips"
        value={s.sipBook > 0 ? formatMoney(s.sipBook) : "—"} empty={!(s.sipBook > 0)}
        sub={s.sipBook > 0 ? "per month" : "No active SIP"} />,
    );
  }
  tiles.push(
    <Tile key="contact" label="Last contact" href="#rel-activity"
      value={ln.last ? (ln.last.kind === "contact" ? day(ln.last.at) : `${lastKindLabel(ln.last.kind)} · ${day(ln.last.at)}`) : "—"}
      empty={!ln.last} tone={oldContact ? "warning" : undefined}
      sub={ln.last ? ago(ln.last.at) : "None recorded"} />,
  );
  tiles.push(
    <Tile key="review" label="Next review"
      value={s.nextReview ? day(s.nextReview) : "—"} empty={!s.nextReview} tone={reviewLate ? "danger" : undefined}
      sub={next ?? (reviewLate ? "Overdue" : s.nextReview ? undefined : "Not scheduled")} />,
  );

  return <div className={tileGrid(tiles.length)}>{tiles}</div>;
}
