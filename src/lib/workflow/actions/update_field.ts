import { eq, sql } from "drizzle-orm";
import { investors, leads, tasks } from "@/db/schema";
import { getCatalog, getField } from "@/lib/filter/catalog";
import { resolveExpression } from "../context";
import type { ActionHandler } from "./index";
import { moveLeadStageForRule } from "@/lib/workflow-rules/after-update";
import { openSubTasksAsTasks } from "@/lib/tasks/carry-sub-tasks";

/**
 * Update fields on the subject record. Only fields declared `writable: true`
 * in the catalog can be written — this is the line of defense against
 * arbitrary SQL via configuration.
 */
export const updateFieldHandler: ActionHandler<any> = {
  type: "update_field",
  async execute(ctx, node, tx) {
    const target = node.config.target ?? "subject";
    if (target !== "subject") {
      throw new Error("update_field: only 'subject' target supported in v1");
    }
    if (!ctx.subjectType || !ctx.subjectId) {
      throw new Error("update_field: no subject");
    }

    const catalog = getCatalog(ctx.subjectType);
    const updates: Record<string, any> = {};
    let leadStage: string | null = null;
    for (const [key, raw] of Object.entries(node.config.updates as Record<string, unknown>)) {
      const def = getField(ctx.subjectType, key);
      if (!def.writable) {
        throw new Error(`update_field: field '${key}' is not writable`);
      }
      const value = typeof raw === "string" ? resolveExpression(raw, ctx) : raw;
      // A lead's stage moves through its journey (transitionTo), as bulk stage
      // change does — never written past it.
      if (ctx.subjectType === "lead" && key === "stage") { leadStage = String(value ?? ""); continue; }
      updates[snakeCaseToDrizzleKey(key)] = value;
    }

    let stageDetail: string | null = null;
    if (leadStage) {
      const moved = await moveLeadStageForRule(tx, ctx.tenantId, ctx.subjectId, leadStage, "Workflow: update field.");
      if (!moved.ok) throw new Error(`update_field: ${moved.detail}`);
      stageDetail = moved.detail;
    }

    if (Object.keys(updates).length === 0) {
      return { kind: "continue", output: { updated: stageDetail ? 1 : 0, ...(stageDetail ? { stage: stageDetail } : {}) } };
    }

    switch (ctx.subjectType) {
      case "investor":
        await tx.update(investors).set(updates as any).where(eq(investors.id, ctx.subjectId));
        break;
      case "lead":
        await tx.update(leads).set(updates as any).where(eq(leads.id, ctx.subjectId));
        break;
      case "task":
        await tx.update(tasks).set(updates as any).where(eq(tasks.id, ctx.subjectId));
        if (updates.status === "completed") await openSubTasksAsTasks(tx, { tenantId: ctx.tenantId, taskIds: [ctx.subjectId], actorUserId: null });
        break;
      default:
        throw new Error(`update_field: unsupported subject '${ctx.subjectType}'`);
    }

    return { kind: "continue", output: { updated: Object.keys(updates).length + (stageDetail ? 1 : 0), fields: Object.keys(updates), ...(stageDetail ? { stage: stageDetail } : {}) } };
  },
};

/** Convert catalog key (`segment_tag`) to Drizzle ORM field name (`segmentTag`). */
function snakeCaseToDrizzleKey(s: string): string {
  return s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
}
