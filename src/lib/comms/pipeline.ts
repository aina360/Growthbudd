/**
 * Unified send pipeline. Called by workflow actions, campaign dispatchers,
 * and manual UI send actions. Routes through:
 *   0. Idempotency — short-circuit a retried workflow step (no double-send)
 *   1. Template + version resolution
 *   2. Variable / token rendering
 *   3. Consent check
 *   4. (WhatsApp only) session window check
 *   5. Compliance gate
 *   5b. Rate limit — per-tenant × channel token bucket (auth/OTP exempt)
 *   5c. Monthly plan quota — per-tenant billing-period message cap (auth/OTP exempt)
 *   6. Insert communications row with full audit snapshot (status='queued')
 *   7. Channel adapter dispatch (Resend gets a stable idempotency key)
 *   8. Stamp external id + status
 *
 * Every step is observable — the resulting communications row carries the
 * consent + compliance snapshot at send time, immutable forever.
 */

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { v4 as uuid } from "uuid";
import type { Tx } from "@/db/client";
import {
  communications,
  consents,
  emailSuppressions,
  templateVersions,
  templates,
  dltTemplates,
  type Consent,
  type Template,
  type TemplateVersion,
} from "@/db/schema";
import { runComplianceChecks, missingMandatoryLines, type ComplianceResult } from "./compliance";
import { resolveTokens, resolveTokenPath, renderTemplateText, type VariableDef } from "./tokens";
import { consentDecision } from "./consent-rule";
import { DO_NOT_CONTACT_REASON, leadOptedOut } from "@/lib/leads/do-not-contact";
import { firmSignOffTokens } from "./firm-sign-off";
import { whatsappAdapter, whatsappProviderId } from "./adapters/whatsapp";
import { emailAdapter } from "./adapters/resend";
import { smsAdapter } from "./adapters/msg91";
import { getTenantIntegration } from "./integrations";
import { resolveEmailSender } from "./sender";
import { asInsuranceFirm, insuranceFirm, type InsuranceFirm } from "@/lib/insurance/brand";
import { consumeRateLimit } from "./rate-limit";
import { renderEmailText } from "@/lib/email-designer/render";
import { loadClientLinkTokens, wantsClientLinkTokens } from "@/lib/comms/client-links";
import { EQUITY_FIELD, OMIT_EQUITY_FIELD, withoutEquityRows } from "@/lib/comms/suitability-email";
import { checkMonthlyQuota } from "./usage";
import { durableDelivery } from "./durable-delivery";
import { firmIntroTokens, readFirmEmailIntro } from "@/lib/firm/email-intro";
import { leadSubject } from "@/lib/comms/lead-subject";
import { privacyContact, privacyNoticePath } from "@/lib/privacy/notice";
import { MINOR_MARKETING_REASON, isMinorRecord } from "@/lib/privacy/minors";
import { recordNoticeSentOnce } from "@/lib/privacy/consent";
import { realEmail } from "@/lib/auth/username-login";


export type DispatchChannel = "whatsapp" | "email" | "sms";

export interface DispatchInput {
  tenantId: string;
  channel: DispatchChannel;
  /** Required for template sends. Omitted for a free-form WhatsApp reply. */
  templateKey?: string;
  /** Free-form WhatsApp text (no template). Only valid inside the 24h session
   *  window; still runs consent + session + the compliance gate (no bypass). */
  freeformText?: string;
  recipient: string;
  variables: Record<string, unknown>;
  category: "transactional" | "utility" | "marketing" | "authentication";
  investorId?: string;
  leadId?: string;
  workflowRunId?: string;
  workflowRunStepId?: string;
  /** Stable dedupe key for provider-level idempotency. Unlike workflowRunStepId
   *  (regenerated on every step retry), this stays constant across retries of the
   *  same logical send (e.g. `wf:<runId>:<nodeId>`), so a retried workflow step
   *  re-sends the SAME key and the channel provider (Resend / Vartify / MSG91)
   *  dedupes it instead of delivering twice. */
  idempotencyKey?: string;
  campaignId?: string;
  /** A/B variant this send belongs to ('a' | 'b') — campaign sends only. */
  variant?: "a" | "b";
  meta?: Record<string, unknown>;
  /** Allow caller to override the locale */
  locale?: string;
  /** Bypass consent check — only allowed for AUTHENTICATION/OTP category */
  bypassConsent?: boolean;
  /** Sending RM — when set, email prefers that user's personal mailbox. */
  actorUserId?: string;
}

export interface DispatchResult {
  communicationId: string;
  status: "sent" | "queued" | "skipped" | "failed";
  error?: string;
  externalId?: string;
  skipped?: {
    reason: string;
    detail?: string;
    findings?: ComplianceResult["findings"] };
}

/** The person an automatic send goes out as: the client's RM, or a lead's owner. Undefined when there is none. */
async function ownerOfRecipient(tx: Tx, input: DispatchInput): Promise<string | undefined> {
  if (input.investorId) {
    const r = await tx.execute(sql`SELECT rm_id::text AS id FROM investors WHERE id = ${input.investorId}::uuid AND tenant_id = ${input.tenantId}::uuid LIMIT 1`);
    return ((r.rows[0] as { id?: string | null } | undefined)?.id) ?? undefined;
  }
  if (input.leadId) {
    const r = await tx.execute(sql`SELECT owner_id::text AS id FROM leads WHERE id = ${input.leadId}::uuid AND tenant_id = ${input.tenantId}::uuid LIMIT 1`);
    return ((r.rows[0] as { id?: string | null } | undefined)?.id) ?? undefined;
  }
  return undefined;
}

/** The firm's (first) active owner, for an automatic send nobody else can carry. */
async function firmOwnerId(tx: Tx, tenantId: string): Promise<string | undefined> {
  const r = await tx.execute(sql`
    SELECT id::text AS id FROM users
     WHERE tenant_id = ${tenantId}::uuid AND status = 'active' AND 'owner' = ANY(roles)
     ORDER BY created_at LIMIT 1
  `);
  return ((r.rows[0] as { id?: string } | undefined)?.id) ?? undefined;
}

export async function dispatch(tx: Tx, input: DispatchInput): Promise<DispatchResult> {
  const communicationId = uuid();

  // -----------------------------------------------------------
  // 0. Idempotency — a retried workflow step must not double-send.
  // If a prior attempt for this (tenant, workflowRunStepId) already produced an
  // in-flight or successful communication, return it instead of sending again.
  // -----------------------------------------------------------
  if (input.workflowRunStepId) {
    const [existing] = await tx
      .select()
      .from(communications)
      .where(
        and(
          eq(communications.tenantId, input.tenantId),
          eq(communications.workflowRunStepId, input.workflowRunStepId)
        )
      )
      .limit(1);
    if (existing && ["queued", "sent", "delivered", "read", "replied", "scheduled"].includes(existing.status)) {
      return {
        communicationId: existing.id,
        status: existing.status === "queued" ? "queued" : "sent",
        externalId: existing.externalId ?? undefined,
      };
    }
  }

  // -----------------------------------------------------------
  // 1 + 2. Resolve template + render  (free-form path skips the template)
  // -----------------------------------------------------------
  let tenantRow = await loadTenant(tx, input.tenantId);
  // The name this mail goes out under, when it is about insurance and the firm has one for that.
  let insuranceName: InsuranceFirm | null = null;
  // A lead is a subject too: without it {{lead.name}}, {{lead.phone}} and the
  // sign-off block went out BLANK on every lead send (only the flat {{name}}
  // a workflow rule passes was filled).
  const subject = input.investorId
    ? await loadInvestor(tx, input.investorId)
    : input.leadId
      ? await loadLead(tx, input.tenantId, input.leadId)
      : null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let version: any;
  let rendered: { text: string; subject?: string; tokens: Record<string, string> };
  // The template's own category is authoritative for the compliance ruleset
  // (templates.category: "category drives compliance ruleset"). Captured here so
  // a transactional/utility template (welcome, onboarding, confirmations) is
  // never hard-blocked by marketing-only rules, even if the calling rule passed
  // category: "marketing".
  let templateCategory: DispatchInput["category"] | undefined;

  if (input.freeformText != null && input.channel === "whatsapp") {
    // Free-form in-session reply — no template. The synthesized version carries
    // the plain text for the adapter (buildVartifySendBody sends body.text when no
    // template name is present). Consent + session + compliance still run below.
    version = { id: null, body: { text: input.freeformText }, variables: [] };
    rendered = { text: input.freeformText, tokens: {} };
  } else {
    if (!input.templateKey) {
      throw new Error("dispatch: templateKey is required for a template send");
    }
    const [tmpl] = await tx
      .select()
      .from(templates)
      .where(
        and(
          eq(templates.tenantId, input.tenantId),
          eq(templates.key, input.templateKey),
          eq(templates.channel, input.channel),
          eq(templates.locale, input.locale ?? "en-IN")
        )
      );
    if (!tmpl) {
      throw new Error(`Template '${input.templateKey}' (${input.channel}) not found`);
    }
    templateCategory = tmpl.category as DispatchInput["category"];
    if (tmpl.status !== "approved") return await skip(tx, communicationId, input, "template_not_approved");
    if (!tmpl.currentVersionId) {
      throw new Error(`Template '${input.templateKey}' has no current version`);
    }
    const [v] = await tx
      .select()
      .from(templateVersions)
      .where(eq(templateVersions.id, tmpl.currentVersionId));
    if (!v) {
      throw new Error("Template version missing");
    }
    version = v;
    if ((v.body as { footer?: { about?: string } } | null)?.footer?.about === "insurance") {
      insuranceName = await insuranceFirm(tx, input.tenantId);
      tenantRow = asInsuranceFirm(tenantRow, insuranceName);
    }
    try {
      // Client-facing tokens (risk.* / suitability.* / link.*) MUST be resolved
      // BEFORE resolveTokens, not after.
      //
      // resolveTokens enforces the template's `required` flags, and resolveOne
      // has no `risk` / `suitability` / `link` root in its namespace map — those
      // namespaces only ever existed as pre-filled values. So a template that
      // DECLARED `risk.category` as required always threw
      //   Required variable 'risk.category' is missing
      // no matter what the client's record held, because the auto-fill that
      // produces it used to run ~116 lines later. The body rendered fine in
      // preview (sample data) and the failure only showed on a real send.
      //
      // Non-fatal, exactly as it was when it ran later: a query hiccup must not
      // block a send that has nothing to do with these namespaces.
      const clientLinkTokens: Record<string, string> = {};
      // Set when the body states the client's equity share but the CRM cannot
      // actually work it out (no profile, or too little of the book has a known
      // asset class). Sending would put a made-up figure in front of a client.
      let unstatableExposure: string | null = null;
      // Set when the sender could give no figure: send without that row.
      let omitEquity = false;
      try {
        // Test the declared variable KEYS too, not just the body: a template can
        // declare `risk.category` while the body renders it only via the subject.
        const bodyStr =
          JSON.stringify((v as any).body ?? {}) +
          JSON.stringify(((v as any).variables ?? []).map((d: any) => d?.key ?? ""));
        const want = wantsClientLinkTokens(bodyStr);
        const subjectId = input.investorId ?? input.leadId;
        const subjectType = input.investorId ? "investor" : "lead";
        if (subjectId && (want.risk || want.suitability || want.riskLink || want.feedbackLink)) {
          const auto = await loadClientLinkTokens(tx, {
            tenantId: input.tenantId,
            subjectType: subjectType as "investor" | "lead",
            subjectId,
            want,
            createdBy: input.actorUserId ?? undefined,
          });
          // Keep only the keys that actually resolved. The loader returns "" for
          // fields it could not fill, and an empty OVERRIDE would beat a
          // template's own `fallback` — the old post-resolve merge skipped
          // blanks (`if (val && …)`), so this keeps that behaviour.
          for (const [k, val] of Object.entries(auto)) {
            if (val && String(val).trim() !== "") clientLinkTokens[k] = val;
          }
          // For a client with no portfolio value the sender (SuitabilityDetailsDialog)
          // gives the share worked out from the schemes, or asks for its row to be
          // left out. Only with a risk profile on record: the note states it.
          const given = (key: string) =>
            String((input.variables as Record<string, unknown> | undefined)?.[key] ?? "").trim() !== "";
          if (subjectType === "investor" && bodyStr.includes(EQUITY_FIELD) && auto["suitability.status"] === "unknown") {
            const hasProfile = !!auto["suitability.band"];
            omitEquity = hasProfile && !given(EQUITY_FIELD) && given(OMIT_EQUITY_FIELD);
            if (!hasProfile || (!given(EQUITY_FIELD) && !omitEquity)) {
              unstatableExposure = auto["suitability.summary"] || "This client's equity exposure cannot be worked out yet.";
            }
          }
        }
      } catch (e) {
        console.warn("[comms] client-link pre-fill skipped:", (e as Error)?.message);
      }
      if (unstatableExposure) {
        throw Object.assign(
          new Error(`Not sent — this email quotes the client's equity exposure, which the CRM can't work out yet. ${unstatableExposure}`),
          { status: 422 }
        );
      }
      if (omitEquity) {
        const body = withoutEquityRows(version.body);
        if (!body) {
          throw Object.assign(
            new Error("Not sent — this template states the equity share outside the comparison table, so it can't be left out. Pick every scheme from the Scheme Master and give its amount."),
            { status: 422 }
          );
        }
        version = { ...version, body, variables: ((version.variables ?? []) as VariableDef[]).filter((d) => d.key !== EQUITY_FIELD) };
      }

      const tokens = resolveTokens(version.variables as VariableDef[], {
        tenant: tenantRow,
        subject,
        context: input.meta,
        // The RM's own input still wins over anything auto-filled.
        overrides: { ...clientLinkTokens, ...((input.variables as Record<string, any>) ?? {}) },
      });
      // Seed the render map as well — the body references these by path and the
      // declared-variable loop only writes keys it was told about.
      for (const [k, val] of Object.entries(clientLinkTokens)) {
        if (val && !(tokens as any)[k]) (tokens as any)[k] = val;
      }
      // Firm-branding tokens the designer email renderer reads to draw the logo +
      // auto-footer (ARN / address / firm name). These aren't template variables,
      // so they must be injected from the tenant record here.
      const t = tenantRow as any;
      const addr = t?.address;
      // Email clients (Gmail/Outlook) can't load a relative logo path — make it
      // absolute against the app's public URL.
      const appBase = (process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
      const rawLogo = String(t?.logoUrl ?? "");
      const absLogo = rawLogo && !/^https?:\/\//i.test(rawLogo)
        ? `${appBase}${rawLogo.startsWith("/") ? "" : "/"}${rawLogo}`
        : rawLogo;
      Object.assign(tokens, {
        tenant_logo_url: absLogo,
        logo_url: absLogo,
        tenant_name: t?.legalName ?? "",
        tenant_display_name: t?.displayName ?? "",
        tenant_arn: t?.arn ?? "",
        // Closing identity (name + ARN) and the pieces the recipes already
        // reference as {{arn_no}} / {{arn_name}} — these were never filled.
        ...firmSignOffTokens({ legalName: t?.legalName, displayName: t?.displayName, arn: t?.arn }),
        euin: t?.principalEuin ?? "",
        firm_website: t?.website ?? "",
        brand_color: t?.primaryColor ?? "",
        firm_address: addr
          ? [addr.line1, addr.line2, addr.city, addr.state, addr.pincode].filter(Boolean).join(", ")
          : "",
        // DPDP: the firm's privacy notice and who answers privacy questions,
        // printed in every email footer (lib/privacy/notice.ts).
        privacy_url: absoluteAppUrl(privacyNoticePath(input.tenantId)),
        privacy_contact: privacyContact(t?.dataProtectionOfficer, { email: t?.email, phone: t?.phone }).email ?? "",
      });
      // The firm's own introduction ({{firm.company_intro}}, {{firm.services}},
      // {{firm.founder_photo_url}}, the firm's custom fields …) from Settings →
      // Email introduction. A field left blank is absent, so a block shown only
      // when it has a value drops out instead of printing an empty section.
      Object.assign(tokens, firmIntroTokens(readFirmEmailIntro(t?.emailIntro), absoluteAppUrl));

      // Fill every merge field the BODY references but the template never
      // declared. resolveTokens above only walks the declared `variables`
      // array, and designer-built templates (including the seeded starters)
      // declare none — so {{investor.name}}, {{investor.rm_name}} and the RM's
      // phone/email all went out BLANK on real sends while previewing fine on
      // sample data. Declared values and caller overrides still win.
      try {
        const bodyStr = JSON.stringify((version as any).body ?? {});
        const referenced = new Set<string>();
        for (const m of bodyStr.matchAll(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g)) referenced.add(m[1]);
        // Also cover the subject line, which lives outside the blocks.
        for (const m of String((version as any).body?.subject ?? "").matchAll(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g)) {
          referenced.add(m[1]);
        }
        // The signature block reads the sender's details straight off the
        // variables envelope rather than through {{...}}, so nothing above
        // would fill them and the sign-off went out with no phone or email.
        if (bodyStr.includes('"signature"')) {
          for (const k of ["investor.rm_name", "investor.rm_email", "investor.rm_phone", "investor.rm_signature_url"]) {
            referenced.add(k);
          }
        }
        for (const path of referenced) {
          if ((tokens as any)[path]) continue;
          const v = resolveTokenPath(path, {
            tenant: tenantRow,
            subject,
            context: input.meta,
            overrides: input.variables as Record<string, any>,
          });
          if (v) (tokens as any)[path] = v;
        }
      } catch (e) {
        console.warn("[comms] undeclared merge-field fill skipped:", (e as Error)?.message);
      }

      // Apply caller-supplied variable values (the compose-modal "Fill in the
      // details" form) for EVERY provided key — including merge fields that live
      // only in the body (e.g. {{transaction.amount}} inside a data_table) and so
      // are NOT in the declared `variables` array. resolveTokens above only loops
      // declared variables, so without this an undeclared field the RM typed would
      // be silently dropped and render blank. The RM typed these → highest
      // priority (they also pre-empt the auto-fill below).
      if (input.variables && typeof input.variables === "object") {
        for (const [k, val] of Object.entries(input.variables as Record<string, unknown>)) {
          if (val != null && String(val).trim() !== "") (tokens as any)[k] = String(val);
        }
      }

      // Auto-fill transaction.* from the investor's MOST RECENT transaction so
      // transaction templates (SIP Confirmed, redemption, etc.) carry real
      // scheme / amount / folio / date on a manual ad-hoc send — where no
      // workflow supplied a transaction context. A caller-provided transaction
      // (input.meta.transaction, e.g. from the transaction.successful workflow)
      // and any already-resolved value WIN; this only fills the blanks. Wrapped
      // so a query hiccup never blocks the send.
      try {
        const bodyStr = JSON.stringify((version as any).body ?? {});
        const wantsTxn = bodyStr.includes("transaction.");
        // A template that references a rejection reason should pull from the
        // sip_rejections table, not a generic transaction.
        const preferRejection = bodyStr.includes("rejection_reason") || bodyStr.includes("transaction.reason");
        const callerTxn = (input.meta as any)?.transaction;
        if (wantsTxn && input.investorId && !callerTxn) {
          const auto = await loadTransactionTokens(tx, input.tenantId, input.investorId, preferRejection);
          for (const [k, val] of Object.entries(auto)) {
            if (val && !(tokens as any)[k]) (tokens as any)[k] = val;
          }
        }
      } catch (e) {
        console.warn("[comms] transaction auto-fill skipped:", (e as Error)?.message);
      }

      // The CLIENT-FACING tokens (risk.* / suitability.* / link.*) are filled
      // ABOVE, before resolveTokens, so the template's `required` flags can see
      // them. Filling them here as well would re-run the query and re-mint a
      // share link for every send.

      try {
        rendered = renderBody(input.channel, version, tokens);
      } catch (err) {
        // Separated from token resolution so the reason names the real step
        // instead of always blaming variables.
        throw new Error(`rendering the ${input.channel} body failed: ${(err as Error)?.message ?? err}`);
      }
    } catch (err) {
      return await skip(
        tx,
        communicationId,
        input,
        "render_error",
        `Template "${input.templateKey ?? "(none)"}": ${(err as Error)?.message ?? String(err)}`
      );
    }
  }

  // -----------------------------------------------------------
  // 3. Consent check
  // -----------------------------------------------------------
  // One rule for every client send (lib/comms/consent-rule): an opt-out always
  // stops it; MARKETING needs a recorded grant; a transactional / utility message
  // goes out unless the client opted out. The snapshot is recorded either way.
  // An approved OTP template is the one bounded exception; callers cannot invent one.
  let consentSnapshot: Consent | null = null;
  const effectiveCategory = input.category === "marketing" || templateCategory === "marketing" ? "marketing" : templateCategory ?? input.category;
  const authentication = templateCategory === "authentication" && input.category === "authentication" && !input.freeformText;
  // (A free-form WhatsApp reply inside an open chat used to be a special case
  // here; it is a transactional message, so the general rule now covers it.)
  if (input.bypassConsent && !authentication) return skip(tx, communicationId, input, "skipped_consent", "Consent exception is limited to approved authentication templates");
  if (!authentication) {
    consentSnapshot = input.investorId ? await getConsent(tx, input.tenantId, input.investorId, input.channel, effectiveCategory === "marketing" ? "marketing" : "transactional") : null;
    const decision = consentDecision(effectiveCategory, consentSnapshot, input.channel);
    if (decision.blocked) {
      return skip(tx, communicationId, input, "skipped_consent", decision.message);
    }
    if (!input.investorId && input.leadId && (await leadOptedOut(tx, input.tenantId, input.leadId))) {
      return skip(tx, communicationId, input, "skipped_consent", DO_NOT_CONTACT_REASON);
    }
  }

  // 3-minor. No marketing to a child (DPDP s.9, lib/privacy/minors.ts) —
  // whatever consent is on file. Service messages are not affected.
  if (effectiveCategory === "marketing" && input.investorId && subject && isMinorRecord(subject as { isMinor?: boolean | null; dob?: string | Date | null })) {
    return skip(tx, communicationId, input, "skipped_consent", MINOR_MARKETING_REASON);
  }

  // -----------------------------------------------------------
  // 3a. Marketing frequency cap (anti-fatigue / WhatsApp-ban protection).
  // Skip a marketing send to a subject who has already received the tenant's
  // configured number of marketing (campaign) messages within the trailing
  // window. Campaign sends are the marketing channel — we proxy "marketing
  // volume" by counting prior campaign-stamped sends to this subject. NULL/0
  // cap disables the gate. Auth/OTP + non-marketing sends are exempt.
  // -----------------------------------------------------------
  if (input.category === "marketing" && input.investorId && input.campaignId) {
    const cap = Number((tenantRow as any)?.marketingFreqCap ?? 0);
    const windowDays = Number((tenantRow as any)?.marketingFreqWindowDays ?? 7) || 7;
    if (cap > 0) {
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(communications)
        .where(
          and(
            eq(communications.tenantId, input.tenantId),
            eq(communications.investorId, input.investorId),
            eq(communications.direction, "outbound"),
            sql`${communications.campaignId} IS NOT NULL`,
            inArray(communications.status, ["sent", "delivered", "read", "replied"]),
            sql`${communications.createdAt} >= now() - ${`${windowDays} days`}::interval`
          )
        );
      if (Number(n ?? 0) >= cap) {
        return await skip(
          tx,
          communicationId,
          input,
          "skipped_frequency_cap",
          `marketing frequency cap reached (${n}/${cap} in ${windowDays}d)`
        );
      }
    }
  }

  // -----------------------------------------------------------
  // 3b. Email suppression — never send to a hard-bounced / unsubscribed address.
  // -----------------------------------------------------------
  if (input.channel === "email") {
    const [supp] = await tx
      .select({ reason: emailSuppressions.reason })
      .from(emailSuppressions)
      .where(and(eq(emailSuppressions.tenantId, input.tenantId), sql`lower(${emailSuppressions.email}) = ${input.recipient.toLowerCase()}`))
      .limit(1);
    if (supp) {
      return await skip(tx, communicationId, input, "skipped_no_contact", `address suppressed (${supp.reason})`);
    }
  }

  // -----------------------------------------------------------
  // 4. WhatsApp session window
  // -----------------------------------------------------------
  let sessionActive = false;
  if (input.channel === "whatsapp" && (input.investorId || input.leadId)) {
    sessionActive = await hasActiveWhatsappSession(tx, input.tenantId, {
      investorId: input.investorId,
      leadId: input.leadId,
    });
  }
  // Free-form (non-template) replies are only permitted INSIDE the 24h window.
  if (input.freeformText != null && !sessionActive) {
    return await skip(
      tx,
      communicationId,
      input,
      "skipped_session",
      "WhatsApp 24h window is closed — send an approved template to reopen the conversation."
    );
  }

  // -----------------------------------------------------------
  // 5. Compliance gate
  // -----------------------------------------------------------
  let dltContent: string | undefined = undefined;
  if (input.channel === "sms") {
    const dltId = extractDltId(version);
    if (dltId) {
      const [dltRow] = await tx
        .select()
        .from(dltTemplates)
        .where(
          and(
            eq(dltTemplates.tenantId, input.tenantId),
            eq(dltTemplates.dltTemplateId, dltId),
            eq(dltTemplates.isActive, true)
          )
        );
      if (dltRow) {
        dltContent = dltRow.content;
      }
    }
  }

  // Email sends ALWAYS carry a non-removable footer (ComplianceFooter in
  // email_renderer / the designer renderer) with the firm name, ARN and the
  // AMFI risk disclaimer. The gate scans `rendered.text` (the template BODY),
  // which doesn't include that footer — so a body without those lines was being
  // falsely blocked even though the recipient would receive them. For email,
  // evaluate against body + the mandatory footer lines the renderer guarantees.
  // This reflects the real sent content; it is NOT a bypass (WhatsApp free-form
  // and SMS have no auto-footer, so they stay fully gated on the body).
  // Effective compliance class — the template's declared category wins over the
  // caller's hint (a welcome/onboarding template stays transactional even if a
  // rule passed "marketing", so it's never a hard block).
  const complianceCategory = effectiveCategory;

  let complianceText = rendered.text;
  if (input.channel === "email") {
    const footerLines = missingMandatoryLines({
      category: complianceCategory,
      text: rendered.text,
      tenant: { legalName: tenantRow?.legalName, arn: tenantRow?.arn },
    });
    if (footerLines.length) complianceText = `${rendered.text}\n\n${footerLines.join("\n")}`;
  }

  const compliance = runComplianceChecks({
    channel: input.channel,
    category: complianceCategory,
    tenant: {
      legalName: tenantRow?.legalName,
      arn: tenantRow?.arn ?? undefined,
      principalEuin: tenantRow?.principalEuin ?? undefined,
      riaRegistered: tenantRow?.riaRegistered ?? false,
    },
    text: complianceText,
    subject: rendered.subject,
    dltTemplateId: input.channel === "sms" ? extractDltId(version) : undefined,
    dltTemplateContent: dltContent,
    whatsappSessionActive: sessionActive,
    hasMarketingConsent: complianceCategory === "marketing" ? consentSnapshot?.status === "granted" : true,
    amcApprovalRef: (version.body as any)?.amcApprovalRef,
  });

  if (compliance.blocked) {
    return await skip(tx, communicationId, input, "skipped_compliance", JSON.stringify(compliance.findings), compliance);
  }

  // -----------------------------------------------------------
  // 5b. Rate limit — cap pathological per-tenant bursts (runaway loops,
  // misconfigured fan-out). Authentication/OTP is exempt inside the limiter.
  // -----------------------------------------------------------
  const rl = consumeRateLimit(input.tenantId, input.channel, input.category);
  if (!rl.allowed) {
    return await skip(
      tx,
      communicationId,
      input,
      "skipped_rate_limit",
      `rate limit exceeded for ${input.channel} (${rl.limitPerMin}/min per tenant)`
    );
  }

  // -----------------------------------------------------------
  // 5c. Monthly plan quota — bound a tenant's total billable channel spend
  // over the billing period (the rate limiter only caps per-minute bursts).
  // Unlimited / unconfigured plans short-circuit; auth/OTP is exempt.
  // -----------------------------------------------------------
  const quota = await checkMonthlyQuota(tx, input.tenantId, input.category);
  if (!quota.allowed) {
    return await skip(
      tx,
      communicationId,
      input,
      "skipped_quota",
      `monthly message allowance reached (${quota.used}/${quota.cap}) — upgrade the plan to send more`
    );
  }

  // -----------------------------------------------------------
  // 6. Pre-insert communications row (status='queued') for audit
  // -----------------------------------------------------------
  await tx.insert(communications).values({
    id: communicationId,
    tenantId: input.tenantId,
    investorId: input.investorId,
    leadId: input.leadId,
    channel: input.channel,
    direction: "outbound",
    templateVersionId: version.id,
    templateKey: input.templateKey,
    status: "queued",
    payload: {
      rendered,
      variables: rendered.tokens,
      meta: input.meta,
      // Who pressed Send: they hear when it is opened or clicked (lib/comms/signals).
      ...(input.actorUserId && !input.workflowRunId && !input.campaignId ? { sentBy: input.actorUserId } : {}),
    } as any,
    workflowRunId: input.workflowRunId,
    workflowRunStepId: input.workflowRunStepId,
    campaignId: input.campaignId,
    variant: input.variant,
    consentSnapshot: consentSnapshot as any,
    complianceSnapshot: compliance.findings as any,
    complianceScore: String(compliance.score) as any,
    queuedAt: new Date(),
  });

  // -----------------------------------------------------------
  // 7. Channel dispatch (adapter)
  // -----------------------------------------------------------
  try {
    const delivered = await durableDelivery(input.tenantId, input.idempotencyKey ?? input.workflowRunStepId ?? communicationId,
      { communicationId, channel: input.channel, investorId: input.investorId, leadId: input.leadId, campaignId: input.campaignId,
        workflowRunId: input.workflowRunId, rendered, consent: consentSnapshot, compliance }, async (markSending) => {
    let adapterResult: { externalId: string; status: "sent" | "queued" };
    if (input.channel === "whatsapp") {
      // Provider chosen centrally (see adapters/whatsapp.ts); credentials are
      // per-tenant (saved once in Settings → Integrations). Vartify only needs
      // an API token; the endpoint defaults to the platform URL.
      const integration = await getTenantIntegration(tx, input.tenantId, whatsappProviderId);
      // Name shown as the sender in the provider's inbox, so a reply lands on a
      // person rather than "automation". Best-effort: an unattributed send
      // (workflow / campaign) simply has no actor.
      let sentByName: string | undefined;
      if (input.actorUserId) {
        const r = await tx.execute(
          sql`SELECT name FROM users WHERE id = ${input.actorUserId}::uuid LIMIT 1`
        );
        sentByName = ((r.rows[0] as any)?.name as string | undefined) ?? undefined;
      }
      await markSending();
      adapterResult = await whatsappAdapter.send({
        sentByName,
        tenantId: input.tenantId,
        templateVersion: version,
        tokens: rendered.tokens,
        renderedText: rendered.text,
        recipient: input.recipient,
        apiKey: integration?.config?.apiKey,
        webhookUrl: integration?.config?.webhookUrl,
        defaultLanguage: integration?.config?.defaultLanguage,
        // Stable across step retries → adapter can dedupe a re-fired send.
        idempotencyKey: input.idempotencyKey ?? input.workflowRunStepId ?? communicationId,
      });
    } else if (input.channel === "email") {
      // One resolver decides the sender: the acting RM's own mailbox → the firm
      // mailbox (SMTP / OAuth) → Resend with the firm's sender identity. OAuth
      // mailboxes get a freshly-minted access token inside resolveEmailSender.
      //
      // An automatic send (a workflow rule, a stage automation) has no one acting,
      // so it goes as the client's own relationship manager (a lead's owner): their
      // mailbox, their name, replies to them. Without this a firm whose only
      // connected mailbox is a person's — Nimesh C Shah's is the owner's — could
      // never send an automatic email, and it fell through to Resend, which has
      // no platform key on production (15 Oct 2026).
      //
      // If that RM has no mailbox either, and the firm has no firm-wide mailbox or
      // Resend key, the automatic send goes through the firm OWNER's mailbox, so one
      // RM without a mailbox does not stop the firm's automatic email.
      const senderUserId = input.actorUserId ?? (await ownerOfRecipient(tx, input));
      let sender = await resolveEmailSender(tx, input.tenantId, senderUserId);
      if (!input.actorUserId && !sender.smtp?.host && !sender.apiKey && !process.env.RESEND_API_KEY) {
        const ownerId = await firmOwnerId(tx, input.tenantId);
        if (ownerId && ownerId !== senderUserId) {
          const viaOwner = await resolveEmailSender(tx, input.tenantId, ownerId);
          if (viaOwner.smtp?.host) sender = viaOwner;
        }
      }
      // Nothing can send: say so BEFORE the delivery is marked as sent, so the
      // row reads "no email account connected", not "provider outcome unknown;
      // reconciliation required" — nothing reached any provider.
      if (!sender.smtp?.host && !sender.apiKey && !process.env.RESEND_API_KEY) {
        throw new Error(
          "No email account is connected for this firm. Connect one in Settings → Email (the firm's mailbox, or the relationship manager's own), then send again."
        );
      }
      await markSending();
      adapterResult = await emailAdapter.send({
        tenantId: input.tenantId,
        templateVersion: version,
        tokens: rendered.tokens,
        rendered,
        recipient: input.recipient,
        category: input.category as any,
        cc: (input.meta?.cc as string[]) ?? [],
        bcc: (input.meta?.bcc as string[]) ?? [],
        apiKey: sender.apiKey,
        smtp: sender.smtp,
        // From: explicit sender email, else the mailbox login address.
        fromOverride: sender.fromEmail ?? (sender.smtp ? sender.smtp.user : undefined),
        fromNameOverride: insuranceName?.name ?? sender.fromName,
        // Client replies route to the MFD's own inbox.
        replyTo: sender.replyTo,
        // Stable across step retries → Resend dedupes a re-fired send.
        idempotencyKey: input.idempotencyKey ?? input.workflowRunStepId ?? communicationId,
        // Link-level click tracking keyed by this comm row: campaigns, and an
        // email a person sent (its first click tells them — lib/comms/signals).
        trackingId: input.campaignId || (input.actorUserId && !input.workflowRunId) ? communicationId : undefined,
      });
    } else {
      const integration = await getTenantIntegration(tx, input.tenantId, "msg91");
      await markSending();
      adapterResult = await smsAdapter.send({
        tenantId: input.tenantId,
        templateVersion: version,
        tokens: rendered.tokens,
        rendered,
        recipient: input.recipient,
        apiKey: integration?.config?.apiKey,
        senderId: integration?.senderConfig?.senderId,
        idempotencyKey: input.idempotencyKey ?? input.workflowRunStepId ?? communicationId,
      });
    }
    return adapterResult;
    });
    await tx
      .update(communications)
      .set({
        externalId: delivered.externalId,
        status: delivered.status,
        sentAt: new Date(),
      })
      .where(eq(communications.id, communicationId));

    // DPDP: every email footer links the firm's privacy notice, so the first
    // email a client or lead receives is the notice reaching them — recorded
    // once per person (lib/privacy/consent.ts). In a savepoint: the record must
    // never undo a message that has already gone.
    if (input.channel === "email" && (input.investorId || input.leadId)) {
      try {
        await tx.transaction((sp) =>
          recordNoticeSentOnce(sp as unknown as Tx, {
            tenantId: input.tenantId,
            subject: input.investorId ? { type: "investor", id: input.investorId } : { type: "lead", id: input.leadId! },
          })
        );
      } catch (e) {
        console.warn("[dispatch] privacy notice record skipped:", (e as Error)?.message);
      }
    }

    return {
      communicationId,
      status: delivered.status,
      externalId: delivered.externalId,
    };
  } catch (err) {
    await tx
      .update(communications)
      .set({
        status: "failed",
        statusReason: (err as Error).message,
        failedAt: new Date(),
      })
      .where(eq(communications.id, communicationId));
    return { communicationId, status: "failed", error: (err as Error).message };
  }
}

async function skip(
  tx: Tx,
  id: string,
  input: DispatchInput,
  reason:
    | "skipped_consent"
    | "skipped_compliance"
    | "skipped_session"
    | "skipped_rate_limit"
    | "skipped_quota"
    | "skipped_frequency_cap"
    | "skipped_no_contact"
    | "template_not_approved"
    | "render_error",
  detail?: string,
  compliance?: ComplianceResult
): Promise<DispatchResult> {
  await tx.insert(communications).values({
    id,
    tenantId: input.tenantId,
    investorId: input.investorId,
    leadId: input.leadId,
    channel: input.channel,
    direction: "outbound",
    templateKey: input.templateKey,
    status: reason.startsWith("skipped_") ? (reason as any) : "failed",
    statusReason: detail ?? reason,
    complianceSnapshot: compliance?.findings as any,
    workflowRunId: input.workflowRunId,
    workflowRunStepId: input.workflowRunStepId,
    campaignId: input.campaignId,
    variant: input.variant,
  });
  // `detail` travels back too: the UI previously showed only the bare status
  // ("Email blocked: render_error"), which told the user nothing they could act on.
  return { communicationId: id, status: "skipped", skipped: { reason, detail, findings: compliance?.findings } };
}

function renderBody(
  channel: DispatchChannel,
  version: TemplateVersion,
  tokens: Record<string, string>
) {
  const body = version.body as any;
  if (channel === "whatsapp") {
    const headerText = body.header?.text ?? "";
    const footerText = body.footer?.text ?? "";
    const bodyText = body.body?.text ?? "";
    const text = [headerText, bodyText, footerText].filter(Boolean).map((t) => renderTemplateText(t, tokens)).join("\n\n");
    return { text, tokens };
  }
  if (channel === "email") {
    // New designer-mode body — extract text via the new renderer's helper so
    // the plain-text fallback covers raw HTML mode + new block types.
    if (body?.mode === "designer" || body?.mode === "html") {
      const text = renderEmailText(body, { variables: unflattenForText(tokens) });
      return {
        subject: renderTemplateText(body.subject ?? "", tokens),
        text: renderTemplateText(text, tokens),
        tokens,
      };
    }
    return {
      subject: renderTemplateText(body.subject ?? "", tokens),
      text: renderTemplateText(body.textFallback ?? extractTextFromBlocks(body), tokens),
      tokens,
    };
  }
  if (channel === "sms") {
    return { text: renderTemplateText(body.text ?? "", tokens), tokens };
  }
  return { text: "", tokens };
}

function extractTextFromBlocks(body: any): string {
  if (!body?.blocks) return "";
  return body.blocks
    .map((b: any) => {
      if (b.type === "text") return b.content ?? "";
      if (b.type === "header") return b.title ?? "";
      if (b.type === "button") return b.label ?? "";
      return "";
    })
    .join("\n\n");
}

/**
 * Nest the flat token map for the plain-text renderer.
 *
 * Designer merge fields are DOTTED paths ("investor.name"); the legacy
 * WhatsApp/SMS tokens are underscore namespaces ("tenant_display_name"). Both
 * must work, so dots are handled first and underscores only as a fallback.
 *
 * Splitting on the first UNDERSCORE alone — what this did — breaks any dotted
 * key that also contains one: "risk.score_display" became ns "risk.score" +
 * rest "display", and "risk.score" is itself a token holding the client's
 * score. Assigning .display onto that string threw
 *   Cannot create property 'display' on string '19'
 * which aborted the whole send. It only bit clients who HAVE a risk score, so
 * it passed every test against a client without one.
 *
 * `setPath` therefore also refuses to descend into a non-object: a leaf and a
 * branch can collide on any tenant's data, and losing one token is a blank
 * field, while throwing loses the entire email.
 */
function unflattenForText(tokens: Record<string, string>): Record<string, unknown> {
  const out: Record<string, any> = {};
  const setPath = (parts: string[], v: string) => {
    let node: any = out;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts[i];
      if (typeof node[p] !== "object" || node[p] === null) node[p] = {};
      node = node[p];
    }
    node[parts[parts.length - 1]] = v;
  };
  for (const [k, v] of Object.entries(tokens ?? {})) {
    // Keep the flat alias too — some templates reference the raw key.
    out[k] = v;
    if (k.includes(".")) {
      setPath(k.split("."), v);
    } else if (k.includes("_")) {
      const idx = k.indexOf("_");
      setPath([k.slice(0, idx), k.slice(idx + 1)], v);
    }
  }
  return out;
}

function extractDltId(version: TemplateVersion): string | undefined {
  const body = version.body as any;
  return body?.dltTemplateId;
}

// ---------------------------------------------------------------------------
// Small helpers — local imports kept off the hot path
// ---------------------------------------------------------------------------

export async function loadTenant(tx: Tx, tenantId: string) {
  const { tenants } = await import("@/db/schema");
  const [t] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
  return t;
}
/**
 * A client-facing sign-off states the firm's REGISTRATION, never the sender's
 * internal department.
 *
 * `users.department` is an org chart field ("advisory", "back_office", …). It
 * was being printed under the sender's name, so client emails went out reading
 * "Advisory" — which implies investment advice, something an AMFI-registered
 * distributor is not registered to give (advice is incidental to distribution).
 * The department never reaches a client now.
 */
const CLIENT_FACING_DESIGNATION = "AMFI Registered Mutual Fund Distributor";

/** Make an app-relative asset path absolute — email clients cannot load "/…". */
function absoluteAppUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const base = (process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
  if (!base) return url;
  return `${base}${url.startsWith("/") ? "" : "/"}${url}`;
}

async function loadInvestor(tx: Tx, id: string) {
  const { investors, users } = await import("@/db/schema");
  const [i] = await tx.select().from(investors).where(eq(investors.id, id));
  if (!i) return null;
  // Enrich with the computed merge tokens templates use but that aren't columns:
  // investor.first_name (first word of name) and investor.rm_name (the RM's name).
  const enriched: any = { ...i };
  enriched.first_name = String((i as any).name ?? "").trim().split(/\s+/)[0] ?? "";
  if ((i as any).rmId) {
    // The signature block needs more than a name: the RM's own contact details
    // and their uploaded signature image, so the email signs off as a person.
    const [rm] = await tx
      .select({
        name: users.name,
        email: users.email,
        phone: users.phone,
        department: users.department,
        signatureUrl: users.signatureUrl,
      })
      .from(users)
      .where(eq(users.id, (i as any).rmId));
    enriched.rm_name = rm?.name ?? "";
    enriched.rm_email = realEmail(rm?.email) ?? "";
    enriched.rm_phone = rm?.phone ?? "";
    enriched.rm_designation = CLIENT_FACING_DESIGNATION;
    // Relative keys must be absolute for Gmail/Outlook, same as the firm logo.
    enriched.rm_signature_url = rm?.signatureUrl ? absoluteAppUrl(rm.signatureUrl) : "";
  } else {
    enriched.rm_name = "";
    enriched.rm_email = "";
    enriched.rm_phone = "";
    enriched.rm_designation = CLIENT_FACING_DESIGNATION;
    enriched.rm_signature_url = "";
  }
  return enriched;
}

/** The lead a send is about, with its owner as the sign-off (lead-subject.ts). */
async function loadLead(tx: Tx, tenantId: string, id: string) {
  const { leads, users } = await import("@/db/schema");
  const [l] = await tx.select().from(leads).where(and(eq(leads.id, id), eq(leads.tenantId, tenantId)));
  if (!l) return null;
  const [owner] = l.ownerId
    ? await tx
        .select({ name: users.name, email: users.email, phone: users.phone, signatureUrl: users.signatureUrl })
        .from(users)
        .where(eq(users.id, l.ownerId))
    : [];
  return leadSubject(l as Record<string, unknown>, owner ?? null, CLIENT_FACING_DESIGNATION, absoluteAppUrl);
}
// Format a numeric amount the Indian way (no ₹ — templates add it). Blank if null.
function fmtAmount(a: unknown): string {
  return a != null && String(a).trim() !== "" ? Number(a).toLocaleString("en-IN") : "";
}
// Format a `date`-column value ("YYYY-MM-DD") to "08 Jun 2026". Blank if null.
function fmtDate(d: unknown): string {
  if (!d) return "";
  const dd = new Date(`${String(d)}T00:00:00`);
  return isNaN(dd.getTime())
    ? String(d)
    : dd.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

/**
 * Pre-formatted `transaction.*` merge tokens auto-loaded from the investor's
 * REAL data, so transaction templates (SIP rejection, SIP confirmed, redemption,
 * statement…) send with actual scheme / amount / folio / date / reason on a
 * manual send — no manual typing. Returns ready-to-substitute strings keyed by
 * dotted token (they drop straight into the renderer).
 *
 * Source priority:
 *   1. When the template needs a rejection reason → the latest `sip_rejections`
 *      row (its own table — scheme/amount/folio/reason/date).
 *   2. Else the most recent executed `transactions` row.
 *   3. Else the latest `sips` registration (natural source for "SIP Confirmed").
 * Empty object when the client has no such record (rows render blank — the
 * honest result; nothing to invent).
 */
async function loadTransactionTokens(
  tx: Tx,
  tenantId: string,
  investorId: string,
  preferRejection: boolean
): Promise<Record<string, string>> {
  const { transactions, sips, sipRejections } = await import("@/db/schema");

  const pack = (v: {
    schemeName?: string | null;
    amount?: unknown;
    folioNumber?: string | null;
    date?: unknown;
    reason?: string | null;
    amcName?: string | null;
  }): Record<string, string> => {
    const reason = v.reason ?? "";
    return {
      "transaction.scheme_name": v.schemeName ?? "",
      "transaction.amount": fmtAmount(v.amount),
      "transaction.folio_number": v.folioNumber ?? "",
      "transaction.transaction_date": fmtDate(v.date),
      "transaction.rejection_reason": reason,
      "transaction.reason": reason,
      "transaction.amc_name": v.amcName ?? "",
    };
  };

  // 1. SIP rejection — its own table, carries the rejection reason.
  if (preferRejection) {
    const [r] = await tx
      .select({
        schemeName: sipRejections.schemeName,
        amount: sipRejections.rejectionAmount,
        folioNumber: sipRejections.folioNumber,
        date: sipRejections.rejectionDate,
        reason: sipRejections.rejectionReason,
        amcName: sipRejections.amcName,
      })
      .from(sipRejections)
      .where(and(eq(sipRejections.tenantId, tenantId), eq(sipRejections.investorId, investorId)))
      .orderBy(desc(sipRejections.rejectionDate))
      .limit(1);
    if (r) return pack(r);
  }

  // 2. Most recent executed transaction.
  const [txn] = await tx
    .select({
      schemeName: transactions.schemeName,
      amount: transactions.amount,
      folioNumber: transactions.folioNumber,
      date: transactions.orderDate,
      reason: transactions.reasonDescription,
      amcName: transactions.amcName,
    })
    .from(transactions)
    .where(and(eq(transactions.tenantId, tenantId), eq(transactions.investorId, investorId)))
    .orderBy(desc(transactions.orderDate))
    .limit(1);
  if (txn) return pack(txn);

  // 3. Latest SIP registration.
  const [sip] = await tx
    .select({
      schemeName: sips.schemeName,
      amount: sips.amount,
      folioNumber: sips.folioNumber,
      date: sips.startDate,
      amcName: sips.amcName,
    })
    .from(sips)
    .where(and(eq(sips.tenantId, tenantId), eq(sips.investorId, investorId)))
    .orderBy(desc(sips.startDate))
    .limit(1);
  if (sip) return pack(sip);

  return {};
}

export async function getConsent(
  tx: Tx,
  tenantId: string,
  investorId: string,
  channel: string,
  scope: "transactional" | "marketing"
) {
  // A blanket `all`-scope consent covers both transactional + marketing. Prefer
  // the exact scope when present, else fall back to an `all` consent.
  const rows = await tx
    .select()
    .from(consents)
    .where(
      and(
        eq(consents.tenantId, tenantId),
        eq(consents.investorId, investorId),
        eq(consents.channel, channel as any),
        inArray(consents.scope, [scope, "all"] as any)
      )
    );
  // Blanket or exact opt-out always wins over another scope's grant.
  return rows.find((r) => r.status === "revoked") ?? rows.find((r) => r.scope === scope) ?? rows.find((r) => r.scope === "all") ?? null;
}
export async function hasActiveWhatsappSession(
  tx: Tx,
  tenantId: string,
  subject: { investorId?: string | null; leadId?: string | null }
): Promise<boolean> {
  const subjectCond = subject.investorId
    ? eq(communications.investorId, subject.investorId)
    : subject.leadId
      ? eq(communications.leadId, subject.leadId)
      : null;
  if (!subjectCond) return false;
  const [row] = await tx
    .select()
    .from(communications)
    .where(
      and(
        eq(communications.tenantId, tenantId),
        subjectCond,
        eq(communications.channel, "whatsapp"),
        eq(communications.direction, "inbound")
      )
    )
    .orderBy(desc(communications.createdAt))
    .limit(1);
  if (!row?.createdAt) return false;
  const elapsed = Date.now() - new Date(row.createdAt).getTime();
  return elapsed < 24 * 60 * 60 * 1000;
}
