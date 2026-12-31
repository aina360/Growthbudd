import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { cleanMenu, cleanRoles, MENU_ROLES, type FirmMenuSettings, type MenuRole } from "./short-menu";

/**
 * The firm's short-menu settings (`firm_menu_settings`, migration 0359), or
 * null when it has never saved any — the defaults then apply. Runs in its own
 * savepoint and never throws: the layout wraps every page, so an error here
 * must cost the short menu, never the page.
 */
export async function loadFirmMenu(tx: Tx, tenantId: string): Promise<FirmMenuSettings | null> {
  try {
    const r = await tx.transaction((sp) =>
      sp.execute(sql`SELECT enabled, menus, only_roles FROM firm_menu_settings WHERE tenant_id = ${tenantId}::uuid`)
    );
    const row = r.rows[0] as { enabled?: boolean; menus?: Record<string, unknown>; only_roles?: string[] | null } | undefined;
    if (!row) return null;
    const menus: Partial<Record<MenuRole, string[]>> = {};
    for (const { key } of MENU_ROLES) {
      if (row.menus && Array.isArray(row.menus[key])) menus[key] = cleanMenu(row.menus[key]);
    }
    return { enabled: row.enabled !== false, menus, only: row.only_roles ? cleanRoles(row.only_roles) : null };
  } catch {
    return null;
  }
}
