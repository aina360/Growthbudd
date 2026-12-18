/**
 * Automatic client categories (lib/investors/category-rules.ts).
 *
 * GET  — the firm's rule (?preview=1 adds what it does to the book right now).
 * POST { rule, dryRun? } — preview a rule (dryRun) or save it; saving a rule
 *       that is switched on grades the book at once.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api/error-handler";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { recordAudit } from "@/lib/audit";
import { loadCategoryRows } from "@/lib/investors/client-categories-server";
import { categoryLadder, ladderProblem, readCategoryRule } from "@/lib/investors/category-rules";
import { applyCategoryRules, loadCategoryRule, previewCategoryRule, saveCategoryRule } from "@/lib/investors/category-rules-server";

export const dynamic = "force-dynamic";

const Money = z.union([z.number(), z.string(), z.null()]).optional();
const Body = z.object({
  rule: z.object({
    enabled: z.boolean(),
    basis: z.enum(["aum", "sip", "either"]),
    bands: z.record(z.object({ minAum: Money, minSip: Money })),
  }),
  dryRun: z.boolean().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const withPreview = new URL(req.url).searchParams.get("preview") === "1";
    const out = await withTenant(session.tenantId, async (tx) => {
      const rule = await loadCategoryRule(tx, session.tenantId);
      return { rule, ...(withPreview ? { preview: await previewCategoryRule(tx, session.tenantId, rule) } : {}) };
    });
    return NextResponse.json(out);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "settings.masters", session.permissions);
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body", issues: parse.error.issues }, { status: 400 });
    const rule = readCategoryRule(parse.data.rule);

    const out = await withTenant(
      session.tenantId,
      async (tx) => {
        if (rule.enabled) {
          const problem = ladderProblem(categoryLadder(rule, await loadCategoryRows(tx)), rule.basis);
          if (problem) return { error: problem };
        }
        if (parse.data.dryRun) return { preview: await previewCategoryRule(tx, session.tenantId, rule) };
        const before = await loadCategoryRule(tx, session.tenantId);
        await saveCategoryRule(tx, session.tenantId, rule);
        const changed = await applyCategoryRules(tx, session.tenantId, { rule });
        await recordAudit(tx, {
          tenantId: session.tenantId,
          actorUserId: session.userId,
          action: "client_category.rule_saved",
          entityType: "tenant",
          entityId: session.tenantId,
          before: before as unknown as Record<string, unknown>,
          after: rule as unknown as Record<string, unknown>,
          meta: { changed },
        });
        return { ok: true, changed };
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );
    if ("error" in out) return NextResponse.json(out, { status: 400 });
    return NextResponse.json(out);
  } catch (err) {
    return handleApiError(err);
  }
}
