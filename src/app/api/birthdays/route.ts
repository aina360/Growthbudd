import { handleApiError } from "@/lib/api/error-handler";
/**
 * GET /api/birthdays — client birthdays bucketed into Past (last 7 days),
 * Today, and Tomorrow. Who counts is lib/investors/birthdays. Powers the header birthday widget (cake icon).
 *
 * Year-agnostic match on MM-DD, computed in SQL against India's date. Firm-wide for owners/branch
 * heads/compliance; own-book only for everyone else.
 */

import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { BIRTHDAY_PAST_DAYS, birthdayClient } from "@/lib/investors/birthdays";
import { INDIA_TODAY } from "@/lib/metrics/scope";

export const dynamic = "force-dynamic";

type Item = { id: string; name: string; dob: string; turning: number | null; waPhone: string | null };

/**
 * The mobile in wa.me form, for the header's "Send wish". A bare 10-digit
 * Indian mobile gets its 91; anything else is passed through as digits. Same
 * rule as the portfolio-link share.
 */
function waPhone(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/\D+/g, "");
  if (!digits) return null;
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `91${digits}`;
  return digits;
}

export async function GET() {
  try {
    const session = await requireSession();
    const firmWide = can(session.roles, "dashboard.view.owner", session.permissions);

    const rows = await withTenant(
      session.tenantId,
      async (tx) => {
        // One row per day looked at: how far off it is, and the age reached on it (a December
        // birthday read in January turned that age last year).
        const r = await tx.execute(sql`
          SELECT i.id, i.name, i.dob,
                 COALESCE(NULLIF(i.whatsapp_phone, ''), i.phone) AS phone,
                 w.g AS days,
                 (EXTRACT(YEAR FROM w.d) - EXTRACT(YEAR FROM i.dob))::int AS turning
          FROM (SELECT g, ${INDIA_TODAY} + g AS d FROM generate_series(${-BIRTHDAY_PAST_DAYS}::int, 1) g) w
          JOIN investors i ON to_char(i.dob, 'MM-DD') = to_char(w.d, 'MM-DD')
          WHERE i.tenant_id = ${session.tenantId}::uuid
            AND ${birthdayClient("i")}
            ${firmWide ? sql`` : sql` AND i.rm_id = ${session.userId}`}
          ORDER BY w.g DESC, i.name
        `);
        return r.rows as Array<{ id: string; name: string; dob: string; phone: string | null; days: number; turning: number }>;
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );

    const today: Item[] = [];
    const tomorrow: Item[] = [];
    const past: Item[] = [];
    for (const row of rows) {
      const age = Number(row.turning);
      const item: Item = { id: row.id, name: row.name, dob: row.dob, turning: age > 0 && age < 130 ? age : null, waPhone: waPhone(row.phone) };
      if (Number(row.days) === 0) today.push(item);
      else if (Number(row.days) > 0) tomorrow.push(item);
      else past.push(item);
    }

    return NextResponse.json({
      today,
      tomorrow,
      past,
      counts: { today: today.length, tomorrow: tomorrow.length, past: past.length },
      // Own book only: "View all" then asks the list for the same.
      ownOnly: !firmWide,
    });
  } catch (err: any) {
    return handleApiError(err);
  }
}
