/**
 * The Birthday report's list (flag birthdayReport, Investment Options
 * 2026-12-31): live clients whose birthday falls between the chosen dates, in
 * birthday order. The page and the PDF / Excel download share it.
 */

import { sql } from "drizzle-orm";
import { isFieldAllowed } from "@/lib/auth/field-gate";
import type { LicenseState } from "@/lib/auth/license";
import { can } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/session";
import { DOB_TYPES } from "@/lib/investors/type-rules";
import { aliveClient } from "@/lib/metrics/scope";
import { LIST_LIMIT, type ReportScope } from "./access";
import { birthdayWindow, type BirthdayRange } from "./birthdays-core";

/** `cfe`: the client's relationship manager, by the name this firm uses for the role. */
export type BirthdayRow = { id: string; name: string; mobile: string | null; email: string | null; dob: string; cfe: string | null };
export type BirthdayShow = { mobile: boolean; email: boolean; year: boolean };
export type BirthdayList = { rows: BirthdayRow[]; total: number; show: BirthdayShow };

export function canSeeBirthdays(session: SessionUser): boolean {
  return (["investor.view.all", "investor.view.assigned"] as const).some((c) => can(session.roles, c, session.permissions));
}

/** The file carries contact details, so it follows the client list's export permission. */
export function canDownloadBirthdays(session: SessionUser): boolean {
  return can(session.roles, "investor.bulk_export", session.permissions);
}

/** The columns this viewer's licence lets them read. A hidden date of birth keeps day and month. */
export function birthdayShow(license: LicenseState): BirthdayShow {
  return {
    mobile: isFieldAllowed(license, "investor", "phone"),
    email: isFieldAllowed(license, "investor", "email"),
    year: isFieldAllowed(license, "investor", "dob"),
  };
}

export async function loadBirthdays(
  tx: any,
  tenantId: string,
  scope: ReportScope,
  range: BirthdayRange,
  show: BirthdayShow,
): Promise<BirthdayList> {
  const days = birthdayWindow(range);
  const day = sql`to_char(i.dob, 'MM-DD')`;
  const inRange = days.all
    ? sql`TRUE`
    : days.wraps
      ? sql`(${day} >= ${days.from} OR ${day} <= ${days.to})`
      : sql`${day} BETWEEN ${days.from} AND ${days.to}`;
  const res = await tx.execute(sql`
    SELECT i.id, i.name, i.dob::text AS dob, i.email,
           COALESCE(NULLIF(btrim(i.phone), ''), NULLIF(btrim(i.whatsapp_phone), ''), NULLIF(btrim(i.alternate_phone), '')) AS mobile,
           u.name AS cfe,
           COUNT(*) OVER () AS total
      FROM investors i
      LEFT JOIN users u ON u.id = i.rm_id
     WHERE i.tenant_id = ${tenantId}::uuid
       AND ${aliveClient("i")}
       AND i.date_of_demise IS NULL
       AND i.dob IS NOT NULL
       AND COALESCE(i.investor_category, 'individual') IN (${sql.join(DOB_TYPES.map((t) => sql`${t}`), sql`, `)})
       AND ${inRange}
       AND ${scope.inv("i.id")}
     -- From the first day picked: late December before early January.
     ORDER BY (${day} < ${days.from}), ${day}, i.name, i.id
     LIMIT ${scope.limit}
  `);
  const raw = res.rows as Array<Record<string, unknown>>;
  return {
    total: Number(raw[0]?.total ?? 0),
    show,
    rows: raw.slice(0, LIST_LIMIT).map((r) => ({
      id: String(r.id),
      name: String(r.name),
      dob: String(r.dob),
      cfe: (r.cfe as string | null) ?? null,
      mobile: show.mobile ? ((r.mobile as string | null) ?? null) : null,
      email: show.email ? ((r.email as string | null) || null) : null,
    })),
  };
}
