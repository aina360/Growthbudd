# FinFreedom33 LLP — Zoho CRM → Aina: runbook (staged 2026-12-23)

Nothing here has run against production. The code is built, unit-tested and type-checked; the SQL paths have **not** been run against a database (no Postgres in the build session). The first preview on staging or production is therefore the real test of the load code — which is why every load is preview-first and rolled back.

## What was built

| Piece | Where |
|---|---|
| Tables `zoho_records` (read-only copy of every Zoho record, subforms included), `zoho_pull_jobs`; `folios.zoho_record_id`, `folios.zoho_snapshot` | `drizzle/migrations/0399_zoho_api_pull.sql` (RLS in the file) |
| Read-only OAuth scopes for a firm with `zohoApiPull` and no `zohoWriteBack` | `src/lib/integrations/zoho/scopes.ts`, used by `/api/integrations/zoho/connect` |
| Pull engine (GET only, field groups of 50, page tokens, `If-Modified-Since` catch-up, shared daily call budget) and its worker | `src/lib/imports/zoho/ff33/{pull-core,engine}.ts`, `src/workers/zoho-pull.ts` |
| Mappers (Contacts, Leads, Deals, Tasks, Events, Risk Profiles, Cases, Feedbacks, Folios, owners) | `ff33/{contacts,modules,deals}.ts` |
| Preview / load orchestrator | `ff33/run.ts` |
| Routes | `/api/imports/zoho/ff33/pull`, `/api/imports/zoho/ff33/load` (owner only, flags `zohoImport` + `zohoApiPull`) |
| Screen | Dashboard → Imports → Zoho CRM (`Ff33ZohoImport`) — replaces the file import for a firm with both flags |
| Shared importers extended (additive) | `run-business.ts` (`opts.plan`, entry status), `business.ts` (`PlannedEntry.status`), `modules.ts` (3 lead statuses), `attachments/core.ts` (Client_Reviews, RTA_Folios, Feedbacks) |
| Tests | `tests/ff33-zoho-import.test.ts` (29) |

## Steps (the user does 1–3; nothing below runs until they say so)

1. Zoho → API Console → create a **Self Client / Server-based** client with READ scopes only (the connect screen requests `ZohoCRM.modules.READ, settings.READ, org.READ, users.READ, coql.READ, files.READ`).
2. Aina Admin → FinFreedom33 → Access: switch on **Zoho CRM import** and **Zoho CRM import: pull through the API**.
3. As the firm's owner: Settings → Integrations → Zoho CRM → connect (the client id / secret from step 1).
4. Dashboard → Imports → Zoho CRM → **Read Zoho now**. ~75,000 records; a few thousand calls (Contacts ~100 fields = 3 field groups × 33 pages). Daily budget default 20,000 calls (shared with the attachments copy); it pauses at the limit and resumes next India day.
5. For each module in the order shown: **Preview** (nothing saved, no Zoho call) → read the owners with no Aina user, the skipped rows with reasons, the breakdown → **Load**. Contacts first.
6. Attachments (existing card on the same page): Preview, then Start.
7. Emails: Read Zoho includes an email phase (one call per client / lead with an email address).
8. Before cut-over: **Read Zoho now** again (catches changes since), then Load each module again (adds only what is new / refreshes what changed).

## Decisions to know

- **Deal stage → entry status**: Trx Approved and Trx Reconciled and Updated → *confirmed* (counted); Trx Rejected or Trx_Status Rejected → *cancelled* (never counted); Trx Link, Trx Retrigger and every stage before a transaction → *draft*. A Deal with no transaction at all is listed as not brought in (it stays in the Zoho copy).
- **Tasks**: an unfinished task more than 30 days past its due date comes in closed (cancelled) with its Zoho status in the remarks (the shared task importer's rule).
- **Folios**: Zoho's units/values are a snapshot only; Aina's AUM comes from registrar files, which will create their own folio rows beside these.
- **Risk profiles**: Zoho's category is used as it is (including Very Aggressive); a profile the client answers in Aina later is never overwritten.
- **Bank accounts**: stored masked (last 4) + IFSC; the full number stays only in `zoho_records`.
- **Password / Web_Login**: ordinary text custom fields on the client (the owner's choice) — readable by anyone who can open the client. After the Contacts load they are removed from the `zoho_records` copy (a later re-pull brings them back there until the next Contacts load).
- **Deceased clients** (Living_Status = Dead, 5): recorded as a custom field; Zoho has no date of death, so no SIP is stopped and no demise date set.
- **Not imported by design**: Families (Accounts), Campaigns, Trx/Purchase Orders, Invoices. Products, Associates (Vendors), Client Reviews and Proposals (Quotes) are kept in the read-only copy only (no Aina screen yet).

## Unverified (check on the first preview)

- Whether the read-only scopes cover reading Emails and attachments/notes (the pull reports a scope error and stops that phase).
- The Zoho field names of `Referral` (assumed to look up the referring Contact), the Feedbacks satisfaction fields (matched by words in their API names) and the Notes `Parent_Id` shape.
- All SQL in `run.ts` / `engine.ts` against a live database.
