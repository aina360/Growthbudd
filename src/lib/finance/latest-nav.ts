/**
 * A scheme's NAV is held twice: `scheme_nav` (AMFI's daily file) and
 * `mf_schemes` (mfapi.in, re-read a batch at a time, so often weeks behind).
 * Show the one with the later date; on the same date, AMFI's. The value and its
 * date always come from the same copy.
 *
 * The query using these must name mf_schemes `m` and scheme_nav `sn`.
 */

import { sql } from "drizzle-orm";

const catalogueIsNewer = sql`(m.nav IS NOT NULL AND (sn.nav IS NULL OR m.nav_date > sn.nav_date))`;

export const latestNavSql = sql`(CASE WHEN ${catalogueIsNewer} THEN m.nav ELSE sn.nav END)`;

export const latestNavDateSql = sql`(CASE WHEN ${catalogueIsNewer} THEN m.nav_date ELSE sn.nav_date END)`;
