import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Promises the NDA makes about the code (clauses 4.7 and 8.2). If one of these
 * fails, the code changed under a signed agreement — fix the code, or publish a
 * new NDA version, never just this test.
 */
const src = (p: string) => readFileSync(p, "utf8");

describe("NDA clause 8.2 — a disconnected integration keeps no credential", () => {
  it("disconnecting a WhatsApp / SMS / email / mailbox integration erases its saved config", () => {
    const body = src("src/lib/comms/integrations.ts");
    const fn = body.slice(body.indexOf("export async function disableTenantIntegration"));
    expect(fn.slice(0, 900)).toMatch(/isActive: false, encryptedConfig: encrypt\("\{\}"\)/);
  });
  it("disconnecting Zoho erases the refresh token and the client secret", () => {
    const body = src("src/lib/integrations/zoho/credentials.ts");
    expect(body).toMatch(/clientSecret: "", refreshToken: undefined/);
  });
  it("disconnecting NSE MF Invest erases its secret and licence key", () => {
    expect(src("src/lib/kyc/credentials.ts")).toMatch(/apiSecret: "", licenseKey: ""/);
  });
});

describe("NDA clause 4.7 — AI calls apply the firm's switch and mask identifiers", () => {
  it("the provider's create() is the guarded one", () => {
    const body = src("src/lib/ai/provider.ts");
    expect(body).toMatch(/return \{ messages: \{ create: guardedCreate \} \}/);
    expect(body).toMatch(/aiEnabledFor\(tenantId\)/);
    expect(body).toMatch(/hideInRequest\(params, ps\)/);
  });
  it("the assistant's own tool loop checks the switch and masks the snapshot and every tool result", () => {
    const body = src("src/lib/ai/assistant/runner.ts");
    expect(body).toMatch(/aiEnabledFor\(opts\.ctx\.tenantId\)/);
    expect(body).toMatch(/registerFields\(snapshot, ps\)/);
    expect(body).toMatch(/registerFields\(out, ps\)/);
    expect(body).toMatch(/hideInRequest\(params as unknown as HideReq, ps\)/);
    expect(body).toMatch(/revealInResponse\(res as unknown as RevealRes, ps\)/);
  });
  it("no other file calls the AI SDK directly", async () => {
    const { execSync } = await import("node:child_process");
    const hits = execSync(`grep -rl "new Anthropic(" src || true`, { encoding: "utf8" }).trim().split("\n").filter(Boolean).sort();
    expect(hits).toEqual(["src/lib/ai/assistant/runner.ts", "src/lib/ai/provider.ts"]);
  });
});

// ── Version 3.1 ─────────────────────────────────────────────────────────────

import { AI_DOC_CONSENT, aadhaarKeepReason, keptLocalWarning, looksLikeAadhaarCard, showsAadhaarNumber, verhoeffValid, AADHAAR_KEPT_LOCAL, UNCHECKED_KEPT_LOCAL } from "@/lib/ai/document-consent";
import { pushSafeData, pushSafeText } from "@/lib/push/scrub";

/** A 12-digit number that passes the Verhoeff check (the last digit chosen to fit). */
function aadhaarLike(first11: string): string {
  for (let d = 0; d < 10; d++) if (verhoeffValid(first11 + d)) return first11 + d;
  throw new Error("unreachable");
}

describe("NDA v3.1 clause 4.7 — a document goes to AI only after confirmation", () => {
  it("the dialog says what the reviewer wrote", () => {
    expect(AI_DOC_CONSENT.title).toBe("AI Document Processing");
    expect(AI_DOC_CONSENT.message).toBe(
      "This document will be processed by our external AI service provider and may contain personal or financial information. Please ensure that you have the necessary authorisation to process this document.",
    );
    expect(AI_DOC_CONSENT.checkbox).toBe("I confirm that I am authorised to submit this document for AI processing.");
    expect([AI_DOC_CONSENT.cancel, AI_DOC_CONSENT.confirm]).toEqual(["Cancel", "Confirm & Process"]);
  });
  it("the policy reader refuses the AI path without the confirmation and audits it before sending", () => {
    const body = src("src/app/api/insurance/extract/route.ts");
    expect(body).toMatch(/aiOn && !aiConfirmed/);
    expect(body).toMatch(/status: 428/);
    expect(body).toMatch(/"ai\.document_processing_confirmed"/);
    expect(body).toMatch(/sha256/);
    expect(body).toMatch(/keepLocalIf: aadhaarKeepReason/);
    const pipe = src("src/lib/insurance/extract/pipeline.ts");
    // a PDF's pictures are read too, and what cannot be read is not sent (v3.2, 4.7(e))
    expect(pipe).toMatch(/pics = await ocrPdfImages\(buffer\)/);
    expect(pipe).toMatch(/DocumentKeptLocalError\("could_not_check"\)/);
    expect(pipe).toMatch(/DocumentKeptLocalError\("too_many_pictures"\)/);
    expect(pipe.indexOf("ocrPdfImages(buffer)")).toBeLessThan(pipe.indexOf("throw new DocumentKeptLocalError(keep)"));
    // the check and the audit both run before the first classifyDocument (the send)
    const keep = pipe.indexOf("throw new DocumentKeptLocalError(keep)");
    const before = pipe.indexOf("await opts.beforeSend?.()");
    const send = pipe.indexOf("structured = await classifyDocument(");
    expect(keep).toBeGreaterThan(0);
    expect(before).toBeGreaterThan(keep);
    expect(send).toBeGreaterThan(before);
  });
  it("the upload page asks before uploading when the AI reader is on", () => {
    const page = src("src/app/dashboard/insurance/new/page.tsx");
    expect(page).toMatch(/<AiDocumentConsentDialog/);
    expect(page).toMatch(/fd\.append\("aiConfirmed", "1"\)/);
    expect(src("src/components/ai/AiDocumentConsentDialog.tsx")).toMatch(/AI_DOC_CONSENT\.aadhaarNote/);
    expect(AI_DOC_CONSENT.aadhaarNote).toMatch(/Do not upload an Aadhaar card/);
  });
  it("OCR never hangs or exits the process when it cannot start", () => {
    const w = src("src/lib/insurance/extract/ocr-worker.ts");
    expect(w).toMatch(/errorHandler:/);
    expect(w).toMatch(/Promise\.race\(\[starting, failed\]\)/);
    expect(w).toMatch(/failed\.catch\(\(\) => \{\}\)/);
    expect(w).toMatch(/unavailableUntil = Date\.now\(\) \+ COOL_DOWN_MS/);
    // every OCR worker in the app is started through it
    for (const f of ["src/lib/insurance/extract/text.ts", "src/lib/insurance/extract-text.ts"]) {
      const body = src(f);
      expect(body).toMatch(/createOcrWorker\(\)/);
      expect(body).not.toMatch(/createWorker\(/);
    }
  });
  it("an Aadhaar card is kept local even when its number is masked or misread", () => {
    expect(looksLikeAadhaarCard("Unique Identification Authority of India\nXXXX XXXX 1234")).toBe(true);
    expect(looksLikeAadhaarCard("VID : 9134 5678 1234 5678")).toBe(true);
    expect(looksLikeAadhaarCard("Mera Aadhaar, Meri Pehchan")).toBe(true);
    expect(looksLikeAadhaarCard("Enrolment No: 1234/56789/01234 ... Aadhaar")).toBe(true);
    // a policy's KYC line is not a card
    expect(looksLikeAadhaarCard("KYC: Aadhaar XXXX XXXX 1234 verified. Government of India stamp duty paid.")).toBe(false);
    expect(aadhaarKeepReason("Policy schedule, sum insured 5,00,000")).toBeNull();
    expect(aadhaarKeepReason("Unique Identification Authority of India")).toBe("aadhaar_card");
    expect(keptLocalWarning("aadhaar_card")).toBe(AADHAAR_KEPT_LOCAL);
    expect(keptLocalWarning("could_not_check")).toBe(UNCHECKED_KEPT_LOCAL);
  });
  it("a full Aadhaar number keeps the document off the AI service", () => {
    const n = aadhaarLike("23412341234");
    expect(showsAadhaarNumber(`Aadhaar No: ${n}`)).toBe(true);
    expect(showsAadhaarNumber(`ID ${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`)).toBe(true);
    // masked, or a 12-digit policy number with no Aadhaar context, or a failing checksum
    expect(showsAadhaarNumber("Aadhaar: XXXX XXXX 1234")).toBe(false);
    expect(showsAadhaarNumber(`Policy number ${n}`)).toBe(false);
    const bad = n.slice(0, 11) + String((Number(n[11]) + 1) % 10);
    expect(showsAadhaarNumber(`Aadhaar ${bad}`)).toBe(false);
  });
});

describe("NDA v3.1 clause 8.2 — stored credentials", () => {
  it("a saved RTA password is shown only after the person's own password is checked", () => {
    const body = src("src/app/api/integrations/rta-mailback/reveal/route.ts");
    expect(body).toMatch(/currentPassword: z\.string\(\)\.min\(1\)/);
    expect(body).toMatch(/bcrypt\.compare\(currentPassword/);
    expect(body).toMatch(/"rta_mailback\.password_view_refused"/);
    expect(body).toMatch(/"rta_mailback\.password_viewed"/);
  });
  it("cancelling or deleting a firm revokes every saved credential at once", () => {
    expect(src("src/lib/comms/integrations.ts")).toMatch(/export async function revokeAllTenantCredentials/);
    expect(src("src/app/api/super-admin/tenants/[id]/status/route.ts")).toMatch(/action === "cancel" \? await revokeAllTenantCredentials/);
    expect(src("src/app/api/super-admin/tenants/[id]/route.ts")).toMatch(/await revokeAllTenantCredentials\(tx, tenantId\)/);
  });
});

describe("NDA v3.1 Schedule A — phone notifications and crash reports carry no identifiers", () => {
  it("push text hides PAN, Aadhaar, e-mails, account numbers and amounts", () => {
    const out = pushSafeText(
      "SIP of ₹5,000 rejected for ABCDE1234F (a/c 123456789012, rahul@example.com, +91 98765 43210) — AUM Rs. 12.5 L",
    );
    expect(out).not.toMatch(/ABCDE1234F|5,000|123456789012|rahul@|98765|12\.5/);
    expect(out).toMatch(/SIP of ₹••• rejected/);
    expect(out).toMatch(/••••9012/);
    expect(pushSafeData({ url: "/dashboard/tasks/1", notificationId: "x", nested: { pan: "ABCDE1234F" } })).toEqual({
      url: "/dashboard/tasks/1",
      notificationId: "x",
    });
  });
  it("every push goes through the scrub", () => {
    const body = src("src/lib/push/expo.ts");
    expect(body).toMatch(/title: pushSafeText\(payload\.title\)/);
    expect(body).toMatch(/body: pushSafeText\(payload\.body\)/);
  });
  it("the mobile crash reporter scrubs events and breadcrumbs", () => {
    const body = src("mobile/src/lib/sentry.ts");
    expect(body).toMatch(/sendDefaultPii: false/);
    expect(body).toMatch(/beforeSend\(event: any\)/);
    expect(body).toMatch(/beforeBreadcrumb\(crumb: any\)/);
  });
});

describe("push scrub leaves ordinary words, dates and times alone", () => {
  it("keeps a date, a time and a short count", () => {
    expect(pushSafeText("Meeting on 09/12/2026 10:30 am with Rahul — 3 tasks due")).toBe(
      "Meeting on 09/12/2026 10:30 am with Rahul — 3 tasks due",
    );
  });
});
