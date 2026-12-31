/**
 * POST /api/public/insurance-form/[token] — the client's filled insurance form,
 * as multipart: the answers in `data`, each file under its question
 * (`field`, or `field.row` when it is one person's). The token is the only
 * credential; lib/insurance/issuance/client-form.ts checks everything again.
 */

import { NextRequest, NextResponse } from "next/server";
import { FORM_FILES_MAX, FormProblems, submitPublicForm } from "@/lib/insurance/issuance/client-form";
import { IssuanceError } from "@/lib/insurance/issuance/core";
import { enforce, enforceLinkToken, PUBLIC_LINK_IP_CEILING } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const refuse = (error: string, status = 400, more: Record<string, unknown> = {}) => NextResponse.json({ error, ...more }, { status });

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const limited = enforce(req, "public.insurance-form", PUBLIC_LINK_IP_CEILING) ?? enforceLinkToken("public.insurance-form", token, 30);
  if (limited) return limited;
  try {
    if (Number(req.headers.get("content-length") ?? 0) > FORM_FILES_MAX + 500_000) return refuse("The files are over 15 MB together. Please use smaller photos.", 413);
    const form = await req.formData().catch(() => null);
    if (!form) return refuse("Your form did not arrive complete. Please check your connection and try again.");
    let answers: unknown;
    try { answers = JSON.parse(String(form.get("data") ?? "")); } catch { return refuse("Your form did not arrive complete. Please try again."); }
    if (!answers || typeof answers !== "object" || Array.isArray(answers)) return refuse("Invalid request");
    const uploads = [];
    for (const [k, v] of form.entries()) {
      if (k === "data" || k === "privacyConsent" || typeof v === "string" || !v.size) continue;
      if (uploads.length >= 60) return refuse("Too many files.");
      uploads.push({ k, name: nameOf(v), bytes: Buffer.from(await v.arrayBuffer()) });
    }
    await submitPublicForm(token, answers as Record<string, unknown>, uploads, form.get("privacyConsent") === "true", req.headers);
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (e) {
    if (e instanceof FormProblems) return refuse(e.message, 400, { problems: e.problems });
    if (e instanceof IssuanceError) return refuse(e.message, e.status);
    console.error("[public insurance form]", e);
    return refuse("Something went wrong. Please try again.", 500);
  }
}
/** A phone's photo often has no ending; the bytes are checked later, the ending has to be there. */
function nameOf(f: File): string {
  const name = (f.name || "photo").replace(/[^\w.\- ()]+/g, "_").slice(-150);
  if (/\.(pdf|png|jpe?g|webp)$/i.test(name)) return name;
  return `${name}.${f.type === "application/pdf" ? "pdf" : f.type === "image/png" ? "png" : f.type === "image/webp" ? "webp" : "jpg"}`;
}
