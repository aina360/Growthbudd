/**
 * Zoho write-back — status and controls (Settings → Integrations → Zoho CRM),
 * for a firm with the "zohoWriteBack" feature flag.
 *
 *   GET   the switch, modules, per-module counts and what was not sent (and why)
 *   POST  { action: "on" | "off" }              the switch (owner)
 *         { action: "modules", modules: {…} }   which areas are sent (owner)
 *         { action: "retry" }                   try every failed / waiting record again
 *         { action: "preview" }                 what WOULD be sent — Zoho is read, never written
 *         { action: "send", module, id }        send one previewed record now (the test before the switch)
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { requireSession } from "@/lib/auth/session";
import { withTenant, type Tx } from "@/db/client";
import { clientMetaFromHeaders, recordAudit } from "@/lib/audit";
import { getZohoConnection } from "@/lib/integrations/zoho/credentials";
import { loadConfig, mergeConfig, switchOn, writebackFlagOn, WB_MODULES, WB_MODULE_LABEL, type WbModule } from "@/lib/integrations/zoho/writeback/config";
import { previewWriteback, sendOne } from "@/lib/integrations/zoho/writeback/engine";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("on") }),
  z.object({ action: z.literal("off") }),
  z.object({ action: z.literal("modules"), modules: z.record(z.enum(WB_MODULES), z.boolean()) }),
  z.object({ action: z.literal("retry") }),
  z.object({ action: z.literal("preview") }),
  z.object({ action: z.literal("send"), module: z.enum(WB_MODULES), id: z.string().uuid() }),
]);

async function gate() {
  const session = await requireSession();
  if (!(await writebackFlagOn(session.tenantId))) {
    return { session, refused: NextResponse.json({ available: false }, { status: 404 }) };
  }
  if (!session.roles.includes("owner")) {
    return { session, refused: NextResponse.json({ error: "Only the firm owner can manage the Zoho write-back." }, { status: 403 }) };
  }
  return { session, refused: null };
}

export async function GET() {
  const { session, refused } = await gate();
  if (refused) return refused;
  const data = await withTenant(session.tenantId, async (tx) => {
    const cfg = await loadConfig(tx, session.tenantId);
    const counts = (await tx.execute(sql`
      SELECT substr(entity_type, 4) AS module,
             count(*) FILTER (WHERE status = 'synced' AND last_synced_at IS NOT NULL)::int AS synced,
             count(*) FILTER (WHERE status = 'error')::int AS failed,
             count(*) FILTER (WHERE status = 'pending')::int AS waiting,
             count(*) FILTER (WHERE status = 'skipped')::int AS not_sent
        FROM zoho_sync_links
       WHERE tenant_id = ${session.tenantId}::uuid AND entity_type LIKE 'wb\\_%'
       GROUP BY 1
    `)).rows as Array<{ module: string; synced: number; failed: number; waiting: number; not_sent: number }>;
    const problems = (await tx.execute(sql`
      SELECT substr(entity_type, 4) AS module, entity_id, status, last_error, attempts, updated_at, meta->>'label' AS label
        FROM zoho_sync_links
       WHERE tenant_id = ${session.tenantId}::uuid AND entity_type LIKE 'wb\\_%' AND status IN ('error', 'pending', 'skipped')
       ORDER BY CASE status WHEN 'error' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, updated_at DESC
       LIMIT 100
    `)).rows;
    return { cfg, counts, problems };
  });
  const byModule = new Map(data.counts.map((c) => [c.module, c]));
  return NextResponse.json({
    available: true,
    enabled: data.cfg.enabled,
    since: data.cfg.since,
    lastRunAt: data.cfg.lastRunAt,
    lastRun: data.cfg.lastRun,
    modules: WB_MODULES.map((key) => ({
      key,
      label: WB_MODULE_LABEL[key].aina,
      zoho: WB_MODULE_LABEL[key].zoho,
      on: data.cfg.modules[key] !== false,
      synced: byModule.get(key)?.synced ?? 0,
      failed: byModule.get(key)?.failed ?? 0,
      waiting: byModule.get(key)?.waiting ?? 0,
      notSent: byModule.get(key)?.not_sent ?? 0,
    })),
    problems: data.problems,
  });
}

export async function POST(req: NextRequest) {
  const { session, refused } = await gate();
  if (refused) return refused;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "That request was not understood." }, { status: 400 });
  const b = parsed.data;
  const { tenantId, userId } = session;
  const meta = clientMetaFromHeaders(req.headers);
  const audit = (tx: Tx, action: string, after: Record<string, unknown>) =>
    recordAudit(tx, { tenantId, actorUserId: userId, action, entityType: "integration", after, ...meta });

  if (b.action === "on") {
    const conn = await withTenant(tenantId, (tx) => getZohoConnection(tx, tenantId));
    if (!conn) return NextResponse.json({ error: "Connect Zoho first." }, { status: 409 });
    // A pause and a restart carry on from where it stopped; the first start begins now.
    await withTenant(tenantId, async (tx) => {
      const cfg = await switchOn(tx, tenantId, userId);
      await audit(tx, "zoho_writeback.on", { since: cfg.since });
    });
    return NextResponse.json({ ok: true });
  }
  if (b.action === "off") {
    await withTenant(tenantId, async (tx) => {
      await mergeConfig(tx, tenantId, { enabled: false });
      await audit(tx, "zoho_writeback.off", {});
    });
    return NextResponse.json({ ok: true });
  }
  if (b.action === "modules") {
    await withTenant(tenantId, async (tx) => {
      const cfg = await loadConfig(tx, tenantId);
      await mergeConfig(tx, tenantId, { modules: { ...cfg.modules, ...b.modules } });
      await audit(tx, "zoho_writeback.modules", { modules: b.modules });
    });
    return NextResponse.json({ ok: true });
  }
  if (b.action === "retry") {
    const n = await withTenant(tenantId, async (tx) => {
      const r = await tx.execute(sql`
        UPDATE zoho_sync_links SET attempts = 1, updated_at = now() - interval '1 hour'
         WHERE tenant_id = ${tenantId}::uuid AND entity_type LIKE 'wb\\_%' AND status IN ('error', 'pending')
         RETURNING id
      `);
      return r.rows.length;
    });
    return NextResponse.json({ ok: true, queued: n });
  }

  const { conn, cfg } = await withTenant(tenantId, async (tx) => ({
    conn: await getZohoConnection(tx, tenantId),
    cfg: await loadConfig(tx, tenantId),
  }));
  if (!conn) return NextResponse.json({ error: "Connect Zoho first." }, { status: 409 });
  const run = <T,>(fn: (tx: Tx) => Promise<T>) => withTenant(tenantId, fn);
  try {
    if (b.action === "preview") return NextResponse.json({ rows: await previewWriteback(tenantId, conn, run, cfg) });
    const rows = await sendOne(tenantId, conn, run, cfg, b.module as WbModule, b.id);
    await withTenant(tenantId, (tx) =>
      audit(tx, "zoho_writeback.send_one", { module: b.module, id: b.id, result: rows.map((r) => ({ action: r.action, zohoId: r.zohoId, reason: r.reason })) })
    );
    return NextResponse.json({ rows });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message.slice(0, 300) }, { status: 502 });
  }
}
