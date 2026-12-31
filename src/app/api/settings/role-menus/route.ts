/**
 * PUT /api/settings/role-menus — the firm's short menu by role
 * (lib/nav/short-menu.ts, `firm_menu_settings`). Admins only (settings.users,
 * the Team & roles capability). The lists only SHOW items a person may already
 * open; nothing here grants access. `only` names the roles that get their list
 * and nothing else.
 */
import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { recordAudit } from "@/lib/audit";
import { cleanMenu, cleanRoles, MENU_ROLES, type MenuRole } from "@/lib/nav/short-menu";
import { loadFirmMenu } from "@/lib/nav/firm-menu";

export const dynamic = "force-dynamic";

const Body = z.object({
  enabled: z.boolean(),
  menus: z.record(z.string(), z.array(z.string()).max(80)),
  only: z.array(z.string()).max(20).optional(),
});

export async function PUT(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "settings.users", session.permissions);
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "Could not read the menus." }, { status: 400 });

    const menus: Partial<Record<MenuRole, string[]>> = {};
    for (const { key } of MENU_ROLES) {
      if (parse.data.menus[key]) menus[key] = cleanMenu(parse.data.menus[key]);
    }

    const only = parse.data.only ? cleanRoles(parse.data.only) : null;
    const onlySql = only === null ? sql`NULL::text[]` : sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(only)}::jsonb))`;

    const saved = await withTenant(session.tenantId, async (tx) => {
      const before = await loadFirmMenu(tx, session.tenantId);
      await tx.execute(sql`
        INSERT INTO firm_menu_settings (tenant_id, enabled, menus, only_roles, updated_by, updated_at)
        VALUES (${session.tenantId}::uuid, ${parse.data.enabled}, ${JSON.stringify(menus)}::jsonb, ${onlySql}, ${session.userId}::uuid, now())
        ON CONFLICT (tenant_id) DO UPDATE
          SET enabled = EXCLUDED.enabled, menus = EXCLUDED.menus,
              only_roles = COALESCE(EXCLUDED.only_roles, firm_menu_settings.only_roles),
              updated_by = EXCLUDED.updated_by, updated_at = now()`);
      const after = { enabled: parse.data.enabled, menus, only: only ?? before?.only ?? null };
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "settings.role_menus",
        entityType: "tenant",
        entityId: session.tenantId,
        before,
        after,
      });
      return after;
    });
    return NextResponse.json({ ok: true, ...saved });
  } catch (err) {
    return handleApiError(err);
  }
}
