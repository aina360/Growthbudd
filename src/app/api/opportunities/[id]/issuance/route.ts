/**
 * /api/opportunities/[id]/issuance — from the approved quote to the policy
 * (lib/insurance/issuance; flag "insuranceIssuance").
 *
 *   GET   the quotation's version, the client's form and where the policy stands
 *   POST  { on: "step" | "form" | "quotation", do, … }; with files as multipart:
 *         the same in `data`, the files in `files`
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { assertActiveLicense } from "@/lib/auth/license";
import { requireSession, type SessionUser } from "@/lib/auth/session";
import { formAct } from "@/lib/insurance/issuance/client-form";
import { MEDICAL_STATUS, PAY_MODES, UW_STATUS } from "@/lib/insurance/issuance/core";
import { act, issuanceEnabled, loadIssuance, quotationAct, scopeOf, type Upload, UPLOAD_MAX_BYTES } from "@/lib/insurance/issuance/service";
import { requireWorkOpportunities } from "@/lib/opportunities/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/), money = z.coerce.number().positive().max(1e12), note = z.string().trim().max(4000), to = z.string().trim().max(500), mail = z.boolean().default(false);
const keys = <T extends string>(list: readonly (readonly [T, string])[]) => z.enum(list.map(([k]) => k) as [T, ...T[]]);

const Step = z.discriminatedUnion("do", [
  z.object({ do: z.literal("requested"), to: to.nullish(), note: note.nullish(), documentIds: z.array(z.string().uuid()).max(20).optional() }),
  ...(["no_proposal", "need_proposal", "proposal", "final", "uw_off", "agreed", "resubmit", "undo_decline"] as const).map((k) => z.object({ do: z.literal(k) })),
  z.object({ do: z.literal("changes"), note: note.min(1), to: to.nullish() }),
  z.object({ do: z.literal("check"), mail }),
  z.object({ do: z.literal("check_answer"), ok: z.boolean(), note: note.nullish() }),
  z.object({ do: z.literal("link"), url: z.string().trim().max(2000).nullish(), dueOn: day.nullish(), mail, extra: z.boolean().optional() }),
  z.object({ do: z.literal("paid"), on: day, amount: money, mode: keys(PAY_MODES), ref: z.string().trim().max(100).nullish(), extra: z.boolean().optional(), to: to.nullish(), mail }),
  z.object({ do: z.literal("medical"), need: z.boolean(), status: keys(MEDICAL_STATUS), on: day.nullish(), note: note.nullish(), mail }),
  z.object({ do: z.literal("underwriting"), status: keys(UW_STATUS), note: note.nullish(), extra: money.nullish(), again: day.nullish(), refund: money.nullish(), mail }),
  z.object({ do: z.literal("answered"), note: note.nullish() }),
  z.object({ do: z.literal("refunded"), index: z.number().int().min(0).max(100), amount: money, on: day, ref: z.string().trim().max(100).nullish(), mail }),
  z.object({ do: z.literal("another_insurer"), insurer: z.string().trim().min(1).max(200) }),
  z.object({
    do: z.literal("policy"), no: z.string().trim().min(1).max(100), startOn: day, renewalOn: day.nullish(), premium: money.nullish(), sumAssured: money.nullish(), frequency: z.string().max(20).nullish(),
    termYears: z.coerce.number().int().positive().max(100).nullish(), payTermYears: z.coerce.number().int().positive().max(100).nullish(), maturityOn: day.nullish(), checks: z.array(z.string().max(40)).max(10).default([]), mail,
  }),
  z.object({ do: z.literal("policy_sent"), mail }),
] as unknown as [z.ZodObject<{ do: z.ZodLiteral<string> }>, ...z.ZodObject<{ do: z.ZodLiteral<string> }>[]]);
const Form = z.discriminatedUnion("do", [
  z.object({ do: z.literal("create"), formKey: z.string().max(40), mail }),
  z.object({ do: z.literal("send") }), z.object({ do: z.literal("link") }), z.object({ do: z.literal("cancel") }), z.object({ do: z.literal("review") }), z.object({ do: z.literal("reopen") }),
  z.object({ do: z.literal("apply"), maps: z.array(z.string().max(20)).min(1).max(20) }),
]);
const Quotation = z.discriminatedUnion("do", [
  z.object({ do: z.literal("revise") }), z.object({ do: z.literal("reopen") }), z.object({ do: z.literal("extend") }), z.object({ do: z.literal("reject"), reason: note.min(1).max(300) }),
]);

const refuse = (error: string, status = 400) => NextResponse.json({ error }, { status });
async function openAt(params: Ctx["params"]): Promise<{ session: SessionUser; id: string } | null> {
  const session = await requireSession(), { id } = await params;
  return z.string().uuid().safeParse(id).success && (await issuanceEnabled(session)) ? { session, id } : null;
}

export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    const at = await openAt(params);
    if (!at) return refuse("Not found", 404);
    return NextResponse.json({ view: await withTenant(at.session.tenantId, (tx) => loadIssuance(tx, at.session, at.id), scopeOf(at.session)) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const at = await openAt(params);
    if (!at) return refuse("Not found", 404);
    const { session, id } = at;
    requireWorkOpportunities(session);
    await assertActiveLicense(session.tenantId, session.roles);

    let body: Record<string, unknown> = {};
    const uploads: Upload[] = [];
    if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
      if (Number(req.headers.get("content-length") ?? 0) > UPLOAD_MAX_BYTES * 2 + 100_000) return refuse("The files are too large together. At most 20 MB.");
      const form = await req.formData().catch(() => null);
      if (!form) return refuse("The upload did not arrive complete. Try again.");
      try { body = JSON.parse(String(form.get("data") ?? "{}")); } catch { return refuse("Invalid request"); }
      for (const f of form.getAll("files").slice(0, 10)) {
        if (typeof f !== "string" && f.size) uploads.push({ name: (f.name || "document").replace(/[^\w.\- ()]+/g, "_").slice(-180), bytes: Buffer.from(await f.arrayBuffer()) });
      }
    } else body = await req.json().catch(() => ({}));

    const { on, ...rest } = body;
    const parsed = on === "step" ? Step.safeParse(rest) : on === "form" ? Form.safeParse(rest) : on === "quotation" ? Quotation.safeParse(rest) : null;
    if (!parsed) return refuse("Invalid request");
    if (!parsed.success) return refuse(WHAT[String(parsed.error.issues[0]?.path[0])] ?? "Check what you entered.");
    if (on === "step") return NextResponse.json(await act(session, id, parsed.data as Parameters<typeof act>[2], uploads));
    if (on === "form") return NextResponse.json(await formAct(session, id, parsed.data as Parameters<typeof formAct>[2]));
    return NextResponse.json({ view: await quotationAct(session, id, parsed.data as Parameters<typeof quotationAct>[2]), warnings: [] });
  } catch (err) {
    return handleApiError(err);
  }
}
const WHAT: Record<string, string> = {
  amount: "Enter the amount.", on: "Pick the date.", startOn: "Pick the policy's start date.", renewalOn: "Pick the renewal date.", no: "Enter the policy number.", note: "Write what it is about.", reason: "Pick why the client said no.",
  mode: "Pick how it was paid.", status: "Pick the status.", dueOn: "Pick the date.", again: "Pick the date.", premium: "Enter the premium.", sumAssured: "Enter the sum insured.", refund: "Enter the refund amount.", extra: "Enter the extra premium.",
};
