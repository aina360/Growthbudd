/**
 * GET /api/integrations/nse-mf/automations — the NSE automation recipes
 * (lib/recipes/nse_orders.ts) and whether this firm has each one, and whether
 * it is on. Adding and switching on go through the existing workflow APIs
 * (install-recipe, publish, PATCH). Owner only, like the NSE card.
 */
import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { requireSession } from "@/lib/auth/session";
import { withTenant } from "@/db/client";
import { NSE_RECIPES } from "@/lib/recipes/nse_orders";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await requireSession();
  if (!session.roles.includes("owner")) return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const keys = NSE_RECIPES.map((r) => r.key);
  const rows = await withTenant(session.tenantId, async (tx) =>
    (
      await tx.execute(sql`
        SELECT w.id, w.recipe_key, w.enabled, (v.status = 'published') AS published
          FROM workflows w
          LEFT JOIN workflow_versions v ON v.id = w.current_version_id AND v.tenant_id = ${session.tenantId}::uuid
         WHERE w.tenant_id = ${session.tenantId}::uuid
           AND w.recipe_key IN (${sql.join(keys.map((k) => sql`${k}`), sql`, `)})
           AND w.paused_reason IS DISTINCT FROM 'deleted'
         ORDER BY w.enabled DESC, w.updated_at DESC`)
    ).rows as Array<{ id: string; recipe_key: string; enabled: boolean; published: boolean | null }>,
  );
  const byKey = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!byKey.has(r.recipe_key)) byKey.set(r.recipe_key, r);
  return NextResponse.json({
    recipes: NSE_RECIPES.map((r) => {
      const w = byKey.get(r.key);
      return { key: r.key, name: r.name, description: r.description, workflowId: w?.id ?? null, enabled: !!w?.enabled, published: !!w?.published };
    }),
  });
}
