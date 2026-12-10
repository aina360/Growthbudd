# Sub-processor Register

**Internal, version-controlled.** Schedule A of the Aina CRM NDA (Version 3.2) refers to
this register. The NDA lists the providers; this file records what each one receives,
where, for how long, and when we last checked. Change it in a pull request, so every
change is dated and reviewed. Any NEW provider of Client Data, or a provider moving data
outside India for the first time, needs the notice period in NDA clause 7.2 before it
goes live.

| | |
|---|---|
| Register version | 1.0 |
| Matches | Aina CRM NDA Version 3.2 (Revised 10 December 2026) |
| Last reviewed | 9 December 2026 |
| Owner | Designated Partner, Aina Tech Services LLP |
| Next review | 9 March 2027, then every quarter, and before any new provider |

"Verified from code" means the repository shows it. "To verify" items must be confirmed
against the provider's own terms or account settings and dated in the last column before
the NDA is signed with a firm.

## A. Providers that process Client Data for Aina

| Provider | What it does | What it receives (verified from code) | Where | Retention / training | DPA | Checked |
|---|---|---|---|---|---|---|
| **Amazon Web Services** | Hosting: EC2 (app + workers), RDS Postgres, S3 (uploaded files, RTA files, backups) | Everything the CRM stores | `ap-south-1` (Mumbai) — every Terraform resource and deploy script names this region | As Aina sets: RTA completed files 14 days (`RTA_KEEP_COMPLETED_DAYS`); backups — **to verify** (RDS snapshot retention, S3 lifecycle) | AWS Customer Agreement + DPA (online) — **to verify it is accepted on the account** | |
| **Anthropic** | AI features (only when the firm switches AI on — off by default since migration 0334) | Typed prompts with PAN, Aadhaar, mobile, email, folio / bank numbers and named clients' names, addresses and nominees replaced by placeholders (`lib/ai/pseudonymise.ts`); an uploaded insurance policy is sent **as uploaded**, only after the "AI Document Processing" confirmation, audited, and never when the on-server check (text + OCR of every picture) finds a full Aadhaar number or an Aadhaar card, or cannot read the file | United States | Commercial API terms — no model training on Client Data. Standard API inputs and outputs are ordinarily deleted within 30 days, subject to legal requirements, security and usage-policy exceptions, feature-specific retention and separately agreed terms. **To verify**: no training opt-in on the account; no feedback submitted containing Client Data; consider a Zero Data Retention agreement | Anthropic Commercial Terms + DPA — **to verify** | |
| **Vartify** (WhatsApp BSP) | Sends WhatsApp messages for the firm | Recipient mobile number, the message text and its variables (client name, amounts, links), delivery status back | **To verify** | **To verify** | **To verify — none on file** | |
| **Meta (WhatsApp Business Platform)** | Carries the WhatsApp message (reached through Vartify) | As Vartify | Outside India | **To verify** (Meta's WhatsApp Business terms) | Through Vartify — **to verify** | |
| **MSG91** | SMS (DLT) and the sign-up mobile code | Recipient mobile, SMS text (DLT template + variables) | India | **To verify** | **To verify** | |
| **Resend** | Platform e-mail fallback when a firm has not connected its own mailbox | Recipient e-mail, subject and body | **To verify** | **To verify** | **To verify** | |
| **Expo** (push service) | Phone notifications to the firm's STAFF (never to clients) | Title and body of the alert **after scrubbing** (`lib/push/scrub.ts`: no PAN, Aadhaar, e-mail, account / folio / mobile numbers or rupee amounts); data block = notification id and an in-app link only | United States (then Apple / Google push) | **To verify** | **To verify** | |
| **Sentry** | Crash reports from the MOBILE app — only when a DSN is configured for the build | Error message and stack, device model, app version, an opaque user id. `sendDefaultPii: false`; every event and breadcrumb scrubbed (`mobile/src/lib/sentry.ts`): same identifiers hidden, request bodies, headers, cookies and query strings dropped, secret-named fields removed. The web app sends nothing to Sentry | **To verify** (project region) | **To verify** | **To verify** | |

## B. Providers a firm connects itself (independent — not Aina's sub-processors)

| Provider | Why independent |
|---|---|
| **Razorpay** | Processes Aina's own subscription payments with the firm; holds no client (investor) data |
| A firm's own mailbox (Google Workspace / Microsoft 365, via OAuth) | The firm's own e-mail account, under its own contract |
| NSE MF Invest (KRA check), Zoho CRM (import) | Connected with the firm's own credentials under its own agreement |
| CAMS / KFintech | Registrars sending the firm's mailback files under the firm's ARN |

## C. Standing rules (checked by `tests/nda-commitments.test.ts`)

1. PAN, bank details, investor holdings and passwords never go through Expo or Sentry
   (the scrubs above; a new push or crash path must use them).
2. A document reaches the AI provider only after the uploader's confirmation, recorded in
   the audit log (`ai.document_processing_confirmed`: user, file name, size, SHA-256,
   time) BEFORE it is sent; a document showing a full Aadhaar number or an Aadhaar card,
   or one the on-server check cannot read, is read on our own server instead
   (`ai.document_kept_local`). **To verify**: production can reach the OCR model download
   (cdn.jsdelivr.net) — if not, every PDF with pictures and every photo stays local.
3. **The AI provider must stay Anthropic while the NDA names it.** The platform can also
   be pointed at Google or OpenAI (Aina Admin → AI settings, or `AI_PROVIDER` /
   `*_API_KEY` env vars; with no setting and only a Gemini key it picks Google). Switching
   is a change of sub-processor: notice under clause 7.2 and a new register version
   first. **To verify now**: production's AI setting is Anthropic.
4. A firm's saved keys, tokens and passwords are erased when it disconnects an
   integration, and all of them at once when the firm is cancelled or deleted
   (`revokeAllTenantCredentials`) — not at the end of the data-deletion cycle.
5. A saved RTA ZIP password is shown only to the owner / `settings.users`, after they
   type their own sign-in password again, and every view (and refused attempt) is
   audited. Retired ZIP passwords are kept only to open older mailback files and are
   erased by "Forget retired passwords" or when the firm ends.

## Change log

| Version | Date | Change |
|---|---|---|
| 1.0 | 9 Dec 2026 | First register, written for NDA v3.1 |
| 1.1 | 10 Dec 2026 | NDA v3.2: Aadhaar check covers pictures and scans; credentials clause 8.2 reworded |
