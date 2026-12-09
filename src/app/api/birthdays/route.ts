import { handleApiError } from "@/lib/api/error-handler";
/**
 * GET /api/birthdays — client birthdays bucketed into Past (last 7 days),
 * Today, and Tomorrow. Powers the header birthday widget (cake icon).
 *
 * Year-agnostic match on MM-DD, computed entirely in SQL against current_date
 * (consistent with the other birthday surfaces). Firm-wide for owners/branch
 * heads/compliance; own-book only for everyone else.
 */

import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";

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

function turning(dob: string): number | null {
  const d = new Date(dob);
  if (isNaN(d.getTime())) return null;
  const age = new Date().getFullYear() - d.getFullYear();
  return age > 0 && age < 130 ? age : null;
}

export async function GET() {
  try {
    const session = await requireSession();
    const firmWide = can(session.roles, "dashboard.view.owner", session.permissions);

    const rows = await withTenant(
      session.tenantId,
      async (tx) => {
        const r = await tx.execute(sql`
          WITH w AS (
            SELECT to_char(current_date, 'MM-DD') AS today_md,
                   to_char(current_date + 1, 'MM-DD') AS tom_md,
                   array(SELECT to_char(current_date - g, 'MM-DD')
                         FROM generate_series(1, 7) g) AS past_md
          )
          SELECT i.id, i.name, i.dob,
                 COALESCE(NULLIF(i.whatsapp_phone, ''), i.phone) AS phone,
            CASE
              WHEN to_char(i.dob, 'MM-DD') = w.today_md THEN 'today'
              WHEN to_char(i.dob, 'MM-DD') = w.tom_md THEN 'tomorrow'
              ELSE 'past'
            END AS bucket
          FROM investors i, w
          -- Active clients only — the same rule as the birthday automation and
          -- the morning notification, so the cake and the bell agree (2026-12-05).
          WHERE i.status = 'active'
            AND i.merged_into_id IS NULL
            AND i.deleted_at IS NULL
            AND i.dob IS NOT NULL
            AND (
              to_char(i.dob, 'MM-DD') = w.today_md
              OR to_char(i.dob, 'MM-DD') = w.tom_md
              OR to_char(i.dob, 'MM-DD') = ANY(w.past_md)
            )
            ${firmWide ? sql`` : sql` AND i.rm_id = ${session.userId}`}
          ORDER BY to_char(i.dob, 'MM-DD') DESC
        `);
        return r.rows as Array<{ id: string; name: string; dob: string; phone: string | null; bucket: string }>;
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );

    const today: Item[] = [];
    const tomorrow: Item[] = [];
    const past: Item[] = [];
    for (const row of rows) {
      const item: Item = { id: row.id, name: row.name, dob: row.dob, turning: turning(row.dob), waPhone: waPhone(row.phone) };
      if (row.bucket === "today") today.push(item);
      else if (row.bucket === "tomorrow") tomorrow.push(item);
      else past.push(item);
    }

    return NextResponse.json({
      today,
      tomorrow,
      past,
      counts: { today: today.length, tomorrow: tomorrow.length, past: past.length },
    });
  } catch (err: any) {
    return handleApiError(err);
  }
}
