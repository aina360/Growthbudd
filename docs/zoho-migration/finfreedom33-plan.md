# FinFreedom33 LLP (ARN-144870) — Zoho CRM → Aina migration plan

Status: DRAFT for the owner's approval (2026-12-23). Nothing has been loaded. Zoho is only ever READ (no delete, no update).

## Source (Zoho CRM org "Finfreedom33 LLP", read through the connected Zoho MCP)

| Zoho module | Records | Notes |
|---|---|---|
| Contacts ("Clients") | 6,545 | 49 custom fields, subforms Reviews + Folio_Details, 2 file-upload fields |
| Leads | 192 | unconverted only; converted leads live on as Contacts / Deals |
| Deals ("Trxs Flows") | 7,601 | Trx_ID, Trx_Type1, Trx_Status, Unit_Trx_Date, Transaction_Flow subform |
| Tasks | 13,677 | |
| Events ("Meetings") | 4,841 | Meeting_Type, Meeting_Status |
| Calls | 6,040 | |
| Risk_Profiles | 5,464 | answers + Risk_Categorisation + score |
| Client_Reviews | 1,295 | review dates, manager, mode, status |
| RTA_Folios | 17,399 | folio per client + scheme |
| Quotes ("Proposals") | 203 | |
| Products | 1,447 | schemes (ISIN, AMC, category) |
| Cases | 3 | |
| Feedbacks | 6 | |
| Vendors ("Associates") | 17 | |
| Notes | ~2,500 | on Contacts, Leads, Meetings … |
| Attachments | ~2,200 files, ~654 MB | on Contacts mostly (PAN, cheque, Aadhaar…) |
| Emails | not countable | per record |
| Users | 11 active + 1 deleted duplicate | |

Not migrated (agreed): Families (Accounts), Campaigns, Trx Orders, Purchase Orders, Invoices.
Empty / nothing to move: Solutions, Complaint_Registration, ARN_EUIN_NISM_Tracker, Families_X_Clients, Clients_X_Clients, Sync_Controller (internal), Zia / Cadence / Scoring / Google Ads system modules.

## Proposed mapping

| Zoho | Aina | Notes |
|---|---|---|
| Contacts | Clients | Zoho id kept in `cf_zoho_record_id` (re-runs update, never duplicate); match an existing client by Zoho id, else by PAN |
| Contact Owner | RM | matched to an Aina user by email / name |
| Sub_Owner | custom field | no co-RM concept on a client |
| Family_Owner, Reffered_Client_Name | family / Referred By | Family_Owner points at the hidden Accounts module → resolved only when it is a client; else kept as text |
| Money fields (Individual_AUM_Rs, SIP_Monthly, Number_of_SIP, XIRR, Total_Active_Folios) | NOT imported | AUM / SIP book come from CAMS / KFintech only |
| Password, Web_Login | NOT imported | they are logins; recommend deleting them from Zoho separately |
| Leads | Leads | Zoho Lead_Status → Aina stage, text kept |
| Tasks | Tasks | closed stay closed; no alerts or reminders created |
| Events | Meetings | completed as RECORDS (no review dates moved backwards) |
| Calls | Activity log | |
| Risk_Profiles | Risk profile history | decision needed: confirmed or provisional (see below) |
| Client_Reviews | Review meetings / review dates | |
| RTA_Folios | Folios (number + scheme only) | units / values ignored |
| Products | Scheme links only | Scheme Master comes from AMFI sync |
| Quotes | Proposals | |
| Cases | Service requests | |
| Feedbacks | Client feedback | |
| Deals (Trx flows) | decision needed (see below) | 7.6k rows |
| Notes | Notes on the client / lead / meeting they hang on | |
| Attachments | Documents / task attachments | needs Zoho connected in Aina (OAuth, read-only scopes) |
| Emails | Communications history (read-only, nothing is sent) | |

## Decisions needed from the owner

1. **Trxs Flows (Deals, 7,601).** They look like transaction requests (Trx_Type, status, confirmation id). Options: (a) historical records on the client's timeline, not counted in business or AUM (recommended — nothing double-counts); (b) tasks; (c) Business Entries (would count in targets and RTA matching).
2. **Risk profiles.** Zoho does not say when / how each was signed. Recommended: record as PROVISIONAL (does not satisfy the 12-month confirmed-profile gate for proposals).
3. **Existing 7 clients in Aina.** Match by PAN and fill blanks only, never overwrite.
4. **Zoho OAuth connection** (read-only scopes: ZohoCRM.modules.READ, ZohoCRM.settings.READ, ZohoCRM.coql.READ, ZohoCRM.files.READ) — needed for attachments and emails; the owner creates the client in Zoho API Console and enters it in Aina Settings → Integrations.
5. **"Zoho CRM import" firm switch** on for FinFreedom33 (Aina Admin).

## Method

1. Build FinFreedom33's mapping beside the existing Investment Options one (`src/lib/imports/zoho/io/`), reusing the shared importers.
2. Preview (dry run) every module first: counts, unmatched owners, skipped rows with reasons. Preview rolls back.
3. Load in order: users → clients → leads → risk profiles / reviews / folios → tasks / meetings / calls → notes → proposals / cases / feedbacks → attachments and emails (background, daily call budget).
4. Cut-over: a final catch-up run (only records changed since the first) just before Zoho is retired.
