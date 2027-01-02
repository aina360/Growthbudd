/**
 * The birthday views: the header's cake, the bell's "birthdays today", the Clients chips and the
 * lists they open. One rule for all of them (2027-01-02): every current client, Dormant ones too,
 * never one who has left or died, on India's date. Birthday messages the CRM sends by itself keep
 * their own rule (Active only).
 */

import { sql, type SQL } from "drizzle-orm";
import { aliveClient, col, INDIA_TODAY } from "@/lib/metrics/scope";

/** How far back "Past" goes. */
export const BIRTHDAY_PAST_DAYS = 7;

/** A client a birthday view may list. */
export const birthdayClient = (alias = "investors"): SQL => sql`${aliveClient(alias)} AND ${col(alias, "date_of_demise")} IS NULL`;

/** The birthday falls from `from` to `to` days from today (negative = gone by). Crosses the new year. */
export const birthdayBetween = (from: number, to: number, alias = "investors"): SQL =>
  sql`to_char(${col(alias, "dob")}, 'MM-DD') IN (SELECT to_char(${INDIA_TODAY} + g, 'MM-DD') FROM generate_series(${from}::int, ${to}::int) g)`;
