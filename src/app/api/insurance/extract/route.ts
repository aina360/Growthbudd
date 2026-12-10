import { handleApiError } from "@/lib/api/error-handler";
/**
 * POST /api/insurance/extract
 *
 * Multipart upload of a policy document (PDF / JPG / PNG, <= 25MB). Reads it
 * with a PDF text-layer extractor (digital PDFs) or OCR (images) — NO AI, no
 * token limits, no API cost — and returns a best-effort structured draft mapped
 * to our insurance schema for the RM to review + edit + save. Persists NOTHING.
 * Gated by insurance.write + an active license.
 *
 * The AI reader sends the DOCUMENT AS UPLOADED to the AI provider (NDA clause 4.7).
 * So it runs only when (a) AI is configured and switched on for the firm, (b) the
 * person ticked the "AI Document Processing" confirmation (form field
 * `aiConfirmed=1`; without it the route answers 428 `needsConfirm`), and (c) the
 * check on our own server — text layer, OCR of every picture in a PDF, OCR of a
 * photo — found no full Aadhaar number and no Aadhaar card, and could read the file
 * at all (lib/ai/document-consent.ts, NDA v3.2 clause 4.7(e)). The confirmation is written
 * to the audit log — user, file name, size, SHA-256, time — BEFORE the document is
 * sent; if that write fails nothing is sent. Otherwise the basic reader runs on our
 * own server and nothing leaves. GET says whether the AI reader is on, so the page
 * asks before it uploads.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { extractDocumentText } from "@/lib/insurance/extract-text";
import { parseInsurancePolicy } from "@/lib/insurance/parse-policy";
import { isAiConfigured } from "@/lib/ai/provider";
import { runExtractionPipeline } from "@/lib/insurance/extract/pipeline";
import { structuredToDraft } from "@/lib/insurance/extract/to-draft";
import { DocumentKeptLocalError } from "@/lib/insurance/extract/pipeline";
import { aiEnabledFor } from "@/lib/ai/firm-switch";
import { noteTenant } from "@/lib/tenant-context";
import { aadhaarKeepReason, keptLocalWarning } from "@/lib/ai/document-consent";
import { withTenant } from "@/db/client";
import { auditLog } from "@/db/schema";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { createHash, randomUUID } from "node:crypto";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// OCR on an image can take a few seconds — give it headroom over the default.
export const maxDuration = 60;

const MAX_BYTES = 25 * 1024 * 1024; // 25 MB — matches the dropzone copy
const ALLOWED = {
  "application/pdf": "application/pdf",
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/png": "image/png",
} as const;

/** The AI reader is used only when AI is configured AND the firm has it switched on. */
async function aiReaderOn(tenantId: string): Promise<boolean> {
  noteTenant(tenantId);
  return (await isAiConfigured()) && (await aiEnabledFor(tenantId));
}

export async function GET() {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    return NextResponse.json({ ai: await aiReaderOn(session.tenantId) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);

    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return NextResponse.json({ error: "expected multipart/form-data with a 'file' field" }, { status: 400 });
    }
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "no file uploaded" }, { status: 400 });
    }

    const mediaType = ALLOWED[file.type as keyof typeof ALLOWED];
    if (!mediaType) {
      return NextResponse.json({ error: "unsupported file type — upload a PDF, JPG, or PNG" }, { status: 415 });
    }
    if (file.size === 0) {
      return NextResponse.json({ error: "the uploaded file is empty" }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ error: "file too large — maximum is 25MB" }, { status: 413 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const aiOn = await aiReaderOn(session.tenantId);
    const aiConfirmed = form.get("aiConfirmed") === "1";
    if (aiOn && !aiConfirmed) {
      return NextResponse.json(
        { needsConfirm: true, error: "Confirm AI document processing to read this file with the AI reader." },
        { status: 428 },
      );
    }
    const docRef = {
      fileName: file.name.slice(0, 200),
      size: file.size,
      mediaType,
      sha256: createHash("sha256").update(buffer).digest("hex"),
    };
    const meta = clientMetaFromHeaders(req.headers);

    // Redesigned document-understanding pipeline: detect → per-page text / OCR →
    // normalize → regex CANDIDATES → the model CLASSIFIES candidates into strictly
    // separated entities (policyholder / proposer / agent / receipt / insurer) and
    // extracts each table independently → every field re-validated + gated at 0.70.
    // This is what stops support emails / care numbers / branch addresses from
    // landing in the customer fields. Falls back to the rule-based text parser
    // when AI isn't configured or the pipeline errors out.
    let aiFailed = false;
    let keptLocal: string | null = null;
    if (aiOn) {
      try {
        const { structured, meta: pipelineMeta } = await runExtractionPipeline(buffer, mediaType, {
          // Runs on the text read on our server, before anything is sent. The
          // confirmation is recorded here too — after the Aadhaar check, before the
          // send — and a failed write throws, so nothing is sent unrecorded.
          keepLocalIf: aadhaarKeepReason,
          beforeSend: async () => {
            await withTenant(session.tenantId, (tx) =>
              tx.insert(auditLog).values({
                id: randomUUID(),
                tenantId: session.tenantId,
                actorUserId: session.userId,
                actorType: "user",
                action: "ai.document_processing_confirmed",
                entityType: "ai_document",
                entityId: null,
                after: { ...docRef, purpose: "insurance_policy_extract", confirmed: true, confirmedAt: new Date().toISOString() },
                ipAddress: meta.ipAddress ?? null,
                userAgent: meta.userAgent ?? null,
              }),
            );
          },
        });
        const draft = structuredToDraft(structured);
        return NextResponse.json({ draft, engine: "ai", meta: pipelineMeta }, { status: 200 });
      } catch (e) {
        if (e instanceof DocumentKeptLocalError) {
          keptLocal = e.reason;
          await withTenant(session.tenantId, (tx) =>
            recordAudit(tx, {
              tenantId: session.tenantId,
              actorUserId: session.userId,
              action: "ai.document_kept_local",
              entityType: "ai_document",
              after: { ...docRef, reason: e.reason },
              ...meta,
            }),
          );
        } else {
        // Fall through to the rule-based parser — but say so: it is far less
        // accurate, and a quiet fallback read as "the upload fills wrong".
        console.error("[insurance/extract] AI reader failed, using the basic reader", e);
        aiFailed = true;
        }
      }
    }

    let extracted;
    try {
      extracted = await extractDocumentText(buffer, mediaType);
    } catch (e: any) {
      return NextResponse.json(
        { error: `Couldn't read the document: ${e?.message ?? "unknown error"}` },
        { status: 422 }
      );
    }

    const cleaned = extracted.text.replace(/\s+/g, " ").trim();

    // A PDF with no text layer is almost certainly a scan — guide the RM to OCR it.
    if (extracted.method === "pdf-text" && cleaned.length < 40) {
      const draft = parseInsurancePolicy("", { ocr: false });
      draft.warnings = [
        ...(keptLocal ? [keptLocalWarning(keptLocal)] : []),
        "This looks like a scanned PDF with no text layer. Upload it as a JPG/PNG photo so it can be read by OCR, or enter the fields manually.",
      ];
      return NextResponse.json({ draft }, { status: 200 });
    }

    const draft = parseInsurancePolicy(extracted.text, { ocr: extracted.method === "ocr" });
    if (keptLocal) {
      draft.warnings = [keptLocalWarning(keptLocal), ...(draft.warnings ?? [])];
    } else if (aiFailed) {
      draft.warnings = [
        "The smart reader could not read this file just now, so a basic reader filled the form. Check every field against the policy, or upload again.",
        ...(draft.warnings ?? []),
      ];
    }
    return NextResponse.json({ draft }, { status: 200 });
  } catch (err: any) {
    return handleApiError(err);
  }
}
