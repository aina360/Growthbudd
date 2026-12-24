/**
 * Each scheme's last NAV of every finished month (scheme_nav_monthly), so a
 * client's holdings can be valued as they stood at a month's end.
 *
 * Source: AMFI's NAV history, public like the daily feed. One request covers
 * every scheme for a range of days, so a month costs one download: its last
 * days, of which each scheme's latest is kept (a month can end on a holiday).
 *
 * The daily job fills what is missing: twelve downloads the first time, then
 * one at the start of each month.
 */
import { sql } from "drizzle-orm";
import { withSystem } from "@/db/client";
import { HISTORY_MONTHS, finishedMonths, istToday, monthEndOf } from "./month-end-dates";
import { NAV_FEED_MIN_RECORDS, parseNavAll, type NavRecord } from "./nav-feed";

const HISTORY_URL = process.env.AMFI_NAV_HISTORY_URL ?? "https://portal.amfiindia.com/DownloadNAVHistoryReport_Po.aspx";

/** Days read from a month's end: longer than any run of market holidays. */
const TAIL_DAYS = 6;
/** Some fund houses publish the last NAV of a month days later: look again until this day. */
const LATE_UNTIL_DAY = 5;

const pad = (n: number) => String(n).padStart(2, "0");

/** Each scheme's latest NAV within the month. */
export function lastNavOfMonth(records: Pick<NavRecord, "schemeCode" | "nav" | "navDate">[], month: string): Map<string, { nav: number; navDate: string }> {
  const out = new Map<string, { nav: number; navDate: string }>();
  for (const r of records) {
    if (r.navDate.slice(0, 7) !== month.slice(0, 7)) continue;
    const held = out.get(r.schemeCode);
    if (!held || r.navDate > held.navDate) out.set(r.schemeCode, { nav: r.nav, navDate: r.navDate });
  }
  return out;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const amfiDate = (iso: string) => `${iso.slice(8, 10)}-${MONTH_NAMES[Number(iso.slice(5, 7)) - 1]}-${iso.slice(0, 4)}`;

async function downloadMonth(month: string): Promise<Map<string, { nav: number; navDate: string }>> {
  const to = monthEndOf(month);
  const from = `${month.slice(0, 8)}${pad(Number(to.slice(8, 10)) - TAIL_DAYS + 1)}`;
  const res = await fetch(`${HISTORY_URL}?frmdt=${amfiDate(from)}&todt=${amfiDate(to)}`, {
    headers: { "user-agent": "mfd-platform/nav-feed" },
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`AMFI NAV history HTTP ${res.status} for ${month.slice(0, 7)}`);
  const navs = lastNavOfMonth(parseNavAll(await res.text()), month);
  // A page that is not the report parses to nothing: fail loudly, as the daily feed does.
  if (navs.size < NAV_FEED_MIN_RECORDS) throw new Error(`AMFI NAV history for ${month.slice(0, 7)} held only ${navs.size} schemes`);
  return navs;
}

async function save(month: string, navs: Map<string, { nav: number; navDate: string }>): Promise<void> {
  const rows = [...navs];
  for (let i = 0; i < rows.length; i += 1000) {
    const values = sql.join(rows.slice(i, i + 1000).map(([code, n]) => sql`(${code}, ${month}::date, ${n.nav}, ${n.navDate}::date)`), sql`, `);
    await withSystem((tx) => tx.execute(sql`
      INSERT INTO scheme_nav_monthly (scheme_code, month, nav, nav_date) VALUES ${values}
      ON CONFLICT (scheme_code, month) DO UPDATE SET nav = EXCLUDED.nav, nav_date = EXCLUDED.nav_date
       WHERE EXCLUDED.nav_date > scheme_nav_monthly.nav_date`));
  }
}

/** Fill the finished months that are missing. One bad month does not stop the others; it is reported at the end. */
export async function refreshMonthEndNavs(opts: { today?: string; months?: number; pauseMs?: number } = {}): Promise<{ filled: string[] }> {
  const today = opts.today ?? istToday();
  const months = finishedMonths(today, opts.months ?? HISTORY_MONTHS);
  const held = await withSystem(async (tx) => {
    const r = await tx.execute(sql`
      SELECT to_char(month, 'YYYY-MM-DD') AS month, count(*)::int AS n FROM scheme_nav_monthly
       WHERE month >= ${months[months.length - 1]}::date GROUP BY month`);
    return new Map((r.rows as Array<{ month: string; n: number }>).map((x) => [x.month, Number(x.n)]));
  });
  const settling = Number(today.slice(8, 10)) <= LATE_UNTIL_DAY ? months[0] : null;
  const due = months.filter((m) => m === settling || (held.get(m) ?? 0) < NAV_FEED_MIN_RECORDS);
  const filled: string[] = [], failed: string[] = [];
  let reason = "";
  for (const [i, month] of due.entries()) {
    // One request at a time, with a breath between: a public server.
    if (i > 0) await new Promise((r) => setTimeout(r, opts.pauseMs ?? 2000));
    try {
      await save(month, await downloadMonth(month));
      filled.push(month.slice(0, 7));
    } catch (err) {
      reason = (err as Error)?.message ?? String(err);
      failed.push(month.slice(0, 7));
    }
  }
  // What was downloaded is saved; the rest is tried again tomorrow.
  if (failed.length) throw new Error(`Month-end NAVs missing for ${failed.join(", ")}: ${reason}`);
  return { filled };
}
