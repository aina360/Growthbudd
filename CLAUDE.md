# CLAUDE.md — Developer guide for this codebase

Welcome. This file is the deep-dive for engineers (and future Claude Code sessions) working in this repository. Read [README.md](README.md) first for the product overview and quick-start.

---

## Mental model

The platform is a **multi-tenant SaaS for Indian Mutual Fund Distributors (MFDs)**. Tenants are MFD firms; users inside a tenant are owner / branch_head / RM / ops / compliance / marketing / investor. The product is built around an **automation & messaging engine** that turns every domain event (rejected SIP, redemption, birthday, NIFTY drop) into a compliance-checked sequence of actions, hands-off.

The **central spine** is:

```
events_outbox  →  outbox poller  →  workflow_triggers  →  workflow_runs
                                            │
                                            ▼
                              action handlers (send_*, create_task, branch, …)
                                            │
                                            ▼
                       comms pipeline (consent → compliance gate → channel adapter)
                                            │
                                            ▼
                              AiSensy WA · Resend email · MSG91 SMS
```

If you understand that diagram you understand the codebase.

---

## Stack

| Layer | Choice | Why |
|---|---|---|
| Web | Next.js 15 (App Router) + React 19 + TypeScript | One repo for UI + API routes |
| DB | Postgres 16 + Drizzle ORM | RLS for multi-tenancy; type-safe queries |
| Queue | BullMQ on Redis 7 | Battle-tested, repeatable jobs, rate-limiting per queue |
| UI | shadcn/ui patterns + Tailwind + React Flow (workflow canvas) | Hireable, fast |
| Validation | Zod | Single source for forms, AST, template variables |
| Email | Resend + React Email | Sane DX, swappable to SES at scale |
| WhatsApp | AiSensy v2 API | India-native BSP, MFDs already use it |
| SMS | MSG91 (DLT-compliant) | Required in India |
| AI | Anthropic Claude API (Sonnet for compose, Haiku for classify) | Production-grade reasoning |
| Auth | NextAuth v5 (scaffolded; not fully wired) | Standard Next pattern |

---

## Directory layout

```
src/
  app/                           Next.js App Router
    api/webhooks/                AiSensy, Resend webhook handlers
    api/segments/preview/        Filter builder live-preview endpoint
    dashboard/                   Authenticated app shell
      workflows/                 Workflow list + recipe library + canvas
      segments/                  Segment list + filter builder
      templates/                 Template list + designer
      communications/            Unified inbox + outbox timeline
      compliance/                DDQ score + expiry watch + audit trail
      investors/, leads/, tasks/, settings/
  components/workflow/           React Flow canvas wrapper

  db/
    client.ts                    Drizzle pool + withTenant() / withSystem() helpers
    schema/                      One file per logical group of tables
      tenants, users, branches, families, investors, folios, transactions,
      leads, tasks, goals, workflows, segments, templates, communications,
      consents, campaigns, outbox, audit, service_requests, compliance
    seed.ts                      `npm run seed` — populates recipes

  lib/
    filter/                      Filter AST, catalog, SQL compiler, JS predicate
      ast.ts        Zod schema for FilterAST + helpers (and/or/p/not)
      catalog.ts    Per-subject field catalog (investor/lead/task/user) — drives UI + compiler
      compiler.ts   compileToSql + compileToSelect — safe parameterized SQL
      predicate.ts  compileToPredicate — in-memory matcher for event-time
    workflow/                    Workflow engine
      schema.ts     Zod schema for graphs/nodes/edges + validateGraph()
      runner.ts     startRun() + executeStep() — the orchestrator
      context.ts    RunContext + resolveExpression / resolveRecord
      actions/      One file per action handler
    comms/                       Communication pipeline
      pipeline.ts   dispatch() — the unified send funnel
      compliance.ts 11 deterministic compliance checkers
      tokens.ts     Typed variable resolver + renderTemplateText
      email_renderer.tsx  React Email block-based renderer (auto-footer)
      adapters/aisensy.ts | resend.ts | msg91.ts
    recipes/                     24 pre-built MFD automation recipes

  workers/                       BullMQ worker process (npm run worker)
    index.ts                     Entry point — starts all workers
    outbox-poller.ts             Drains events_outbox; matches triggers
    workflow-runner.ts           Executes queued workflow runs
    segment-materializer.ts      Re-materializes dynamic segments
    master-scheduler.ts          Fires schedule-kind triggers
    aisensy-template-sync.ts     Polls AiSensy for Meta approval status
    queues.ts                    BullMQ queue + Redis connection helpers

drizzle/
  migrations/
    0001_rls_policies.sql        Enables RLS + tenant_isolation policy on every domain table
```

---

## Multi-tenancy: the hard rule

**Every domain table has `tenant_id`. Every query is wrapped in `withTenant(tenantId, async (tx) => ...)`. RLS does the rest.**

```ts
// In an API route:
await withTenant(session.tenantId, async (tx) => {
  return tx.select().from(investors).where(...);  // RLS scopes automatically
});
```

`withTenant` sets the `app.tenant_id` Postgres session variable for the duration of the transaction. Every RLS policy reads it. If you forget, the query returns zero rows (RLS rejects). Never call `db.transaction()` directly outside system-context tooling.

System-level operations that legitimately need cross-tenant access (the outbox poller, the segment materializer scanning all tenants) use `withSystem()` — guarded by `ALLOW_SYSTEM_TX=1` env var.

**When you add a new table:** include `ENABLE`/`FORCE ROW LEVEL SECURITY` + a `tenant_isolation` policy in the table's own migration (every migration after 0030 does this — copy the pattern from a recent one). The static `tenant_tables` array in `0001_rls_policies.sql` is **historical/stale** — actual coverage is enforced by the dynamic backfill in `0030_rls_backfill_all_tenant_tables.sql` and verified in CI by `npm run check:rls`, which fails the build if any `tenant_id` table lacks a policy. Don't rely on editing the 0001 array.

**The tenant policy is rewritten automatically — keep copying the OLD form.** The standard
`tenant_id = app_tenant_id() OR app_is_platform_admin()` blocks Postgres from using `tenant_id` as an
index condition (a query that leaves the tenant to RLS reads every firm's rows). After every run,
`migrate:all` converts each standard `tenant_isolation` policy to
`tenant_id = ANY (CASE WHEN app_is_platform_admin() THEN ARRAY(SELECT t.id FROM public.tenants t) ELSE ARRAY[app_tenant_id()] END)`
(migration 0335, `scripts/lib/rls-policies.ts`): one table at a time, `lock_timeout` 5 s, never fatal,
bespoke policies untouched, tables whose `tenant_id` is nullable or has no foreign key to `tenants` untouched
(the old shape lets a platform admin see rows the new one would hide; declare `tenant_id uuid NOT NULL
REFERENCES tenants(id)` on a new table), and `npm run check:rls` fails if an eligible one is left on the old shape. Undo with
`npx tsx scripts/rls-normalize.ts --revert`. Measured: a small firm's date-range query 31 → 0.9 ms,
a one-client lookup 19 → 0.06 ms (`scripts/rls-planner-probe.sql`, run by the "RLS planner probe"
workflow). Still name `tenant_id` in hot queries where you can; it is no longer required for speed.
**Its cost:** Postgres prices a `tenant_id`-led index about ten times higher under the new shape, so a
per-row lookup can switch to a far worse index (two queries went 20x slower on 10 Dec 2026). Read a big
table once (`MATERIALIZED` CTE + `IN`), never once per row. It also prefers a hash join over the
whole table to an id lookup: to look up a few rows by id, use `LEFT JOIN LATERAL (… WHERE x.id =
t.x_id OFFSET 0)` (the client history read every folio of the firm per batch until 12 Dec 2026), and
match an optional key against a small `MATERIALIZED` set, not the big table — a `folio_number`
match on `folios` picks the trigram index, ~0.7 ms a row.

---

## The mobile app follows the CRM (2026-12-16)

The firm's rule: a change made in the CRM — firm-wide or for one firm — reaches
the app in that firm's login, without waiting for an app release.

- **Who sees what** stays the app's own-book default (an RM their book, a
  branch head their branch; owner / ops / back office the firm —
  `lib/mobile/access.ts`), but a capability TICKED for a person beyond their
  roles' defaults widens the app as it widens the web (`mobileStepUp`), one
  UNTICKED for a firm-wide role takes the firm view away (`mobileSeesAll`),
  and both shared-book switches (`sharedClientBook`, `clientBookEverywhere`)
  open the app's client book (`mobileOwnBookApplies`). A branch head with no
  branch sees their own work, never nothing. New mobile scoping goes through
  these helpers — never a hard-coded role list.
- **Per-firm settings reach the app through `GET /api/mobile/config`**
  (`lib/mobile/config.ts`): every feature flag, the modules this person may
  open, the firm's masters, custom fields and the task request types after its
  switches. A new per-firm setting the app must honour goes in that feed; a
  new feature flag must say what it does in the app.
- **App code ships over the air** (EAS Update, channel `production`); only a
  native change needs a store build. See `mobile/README`.

## The Filter AST — one query language, three consumers

`src/lib/filter/ast.ts` defines a recursive JSON AST: groups (`AND`/`OR` with `not`) of predicates (`field op value`). Three consumers:

1. **`compileToSql(ast, subject)`** → parameterized SQL fragment for batch queries
2. **`compileToPredicate(ast, subject)`** → in-memory `(row) => boolean` for event-time matching
3. **UI filter builder** at `/dashboard/segments/new` — generates the AST visually

The **catalog** (`src/lib/filter/catalog.ts`) is the source of truth for what's queryable per subject. To add a new field: append a row to the catalog — the UI, compiler, and AI assistant auto-pick it up. The catalog enforces which operators each field supports.

**Security:** the AST can only reference catalog fields. Values are always parameterized. There is no way for user input to inject SQL.

`date_period` (value: a key from `lib/reports/period.ts` — `month`, `fy`, `last_fy`, `last_30` …) means "is in This month / This FY …", resolved TODAY in India time, so a saved filter always means the current window.

## The Advanced filter on lists (`?af=`, 2026-12-11)

Every main list has one "Advanced filter" button: a panel of AND / OR
conditions with dropdowns and multi-select, applied together. Its value is the
Filter AST as JSON in `?af=` (`src/lib/filter/url-ast.ts`).

- **Page**: `advancedFilterConds` (`src/lib/filter/embed.ts`) goes into the
  page's own WHERE, so it only ever narrows what the viewer may see. The
  button is `<AdvancedFilterButton subject fieldOptions>`, and
  `loadAdvancedFilterOptions` (`options.ts`) fills the dropdowns under the same
  access scope. It joins users and branches, so qualify every column in the
  scope SQL with its table.
- **A firm's custom fields are conditions too** (clients and leads, `lib/filter/custom-fields.ts`): the field
  key carries the type (`cfs_<key>` choice, `cfm_` several, `cfa_` number, `cfd_` date, `cfb_` tick box, `cft_`
  text), so `getField` builds the definition from the key and no page, export or `ids` route loads anything.
  `FilterBuilder` fetches the firm's definitions for the menu, so custom reports and campaign audiences offer
  them as well. Not the segment builder, and not event-time (in-memory) criteria, which refuse them.
- **Export and "Select all" must use the same conditions as the list.** When a
  page gains a filter, the export module and its `ids` route gain it too.
- **A default that hides rows** (exited clients, closed tasks) steps aside when
  the filter names that field (`filterMentions`).
- **Side panel**: the builder opens as a panel down the right edge of the
  screen (full screen on a phone) and the field list has a search box — for
  every firm since 2026-12-11 (it began as We Care's `filterSidePanel` flag,
  now unused). The panel is a NON-modal dialog on purpose: the menus render on
  `<body>`, and a modal one would take the focus from their search boxes.
- **The dropdown values must stay cheap** (`lib/filter/options.ts`). A name
  looked up through the row's id is read once for the list (`lookupParts`),
  never per row, and each query is capped at 4 seconds: past that the page
  opens with those fields typed. In the catalog, never match an id with
  `COALESCE(…)` — under RLS Postgres then ignores the index; use `CASE`. On
  2026-12-11 that one lookup over 45,000 tasks took We Care's Tasks page down.
- **A figure beside a list must never take the page down** (`runCapped`, `lib/capped-query.ts`): a count or a dropdown's
  values runs under its own few seconds, and past that it is left out. MF Transactions counted by joining every
  transaction to its client, for totals it no longer showed, and stopped opening for Ahpal (2027-01-02);
  `lib/transactions/page-figures.ts` now counts from an index, less the rows of clients in Trash or merged away.
- `?adv=` was an older, one-firm version; `legacyFilterHref` redirects saved
  links. Do not bring it back.

## Saved filters on lists (2026-12-31, every firm)

Each person's named filter combinations, per list, kept on the server (`saved_filters`, migration 0464; `lib/saved-filters/`,
`/api/saved-filters`). A list is known by its address and a filter is its query string without page numbers.

- **Where it shows**: `SavedFiltersSection` sits at the top of the `CompactFilterBar` Filters panel and of the Advanced filter
  panel, so a list with either has it with nothing to add. A list filtered only by chips drops in `<CustomViews viewsKey>`.
  Ready-made views go through `<CustomViews presets>`. Views a browser had kept are moved to the server once.
- **The count comes from the Export module** (`COUNT_SOURCES`, `counts.ts`), so an export must read the page's filters. When a
  page gains a filter, add it to its export; if the export cannot read it (a dashboard drill-down), list it in that source's
  `skip`, and use `countable` where someone's export holds less than their list. No number is better than a wrong one.

## Reports — Zoho-style (2026-11-19)

The firm asked for Zoho CRM's Reports; what that became:

- **Standard reports** (`/dashboard/reports/[key]`) have quick filters — Period,
  RM / team member, Branch — in the URL. A report's SQL opts in by calling the
  scope helpers: `s.inPeriod(col)` (India-midnight bounds, index-friendly),
  `s.inv` / `s.lead` / `s.fam` / `s.sr` (also apply RM / Branch: a client fact
  follows the client's RM), `s.staff(col)` for per-person rows, and
  `s.limit` (2,000, and the page says so when it is hit). A filter is only
  shown when the report calls its helper; filters only ever narrow the
  viewer's access. Each report's `period` is the window it was hard-coded to
  before, so nothing moved until someone picks another. "Save view" stores the
  report + its filters under the person's name (`report_user_prefs.views`).
- **Custom reports** (`lib/reports/run.ts`): group / pivot keys may bucket a
  date — `"<field>@month"` (day · week · month · quarter (FY, Apr–Jun = Q1) ·
  fy · year, `lib/reports/grouping.ts`) — or use a category column
  `"cat:<id>"` (number bands / value groups, `lib/reports/categories.ts`; the
  SQL emits only bucket codes, labels are applied in JS). The run API takes
  the viewer's quick filter (`filter`, ANDed — narrow only), a `drill` (the
  group values behind a clicked number) and paging; detailed rows carry
  `__link` to their record. New definition options go in
  `lib/reports/definition.ts` (zod strips unknown keys).
- **Who sees a custom report**: `canSeeSavedReport` — creator, team / firm
  shared, or the owner — on every route (get, run, export, send, clone).
- **Delete is "Recently deleted"** (`deleted_at`, 30 days, restore or erase;
  the nightly ops scan purges). **Favourites and Recently viewed** live on the
  server (`report_user_prefs`, a custom report's `starred_by` / `viewed_by`).
- **Schedules run in INDIA time** (they used the server clock — UTC — so 9:00
  arrived at 14:30), daily / weekly / monthly / yearly, to team members (their
  current email) and typed emails, optionally with the Excel file
  (`lib/reports/workbook.ts`, the same rows as Export).
  A schedule may go to **everyone** in the team (`schedule.everyone`: each active member's email when it is sent; offered
  where the firm has `reportsToEveryone`, and We Care's "Daily Business Report" goes so at 6 PM, migration 0498). The
  scheduler ticks every five minutes and claims a report before sending it.
  Report mail leaves from the firm's mailbox, else the platform's (never a bare `emailAdapter.send`: production has no
  shared Resend key), and each send is recorded (`report.emailed`), shown on the report page as "Last emailed".
- **Every report page uses the same access rule** (`lib/reports/access.ts`:
  `openReport` → scope + the URL's Period / RM / Branch, `reportFilterOptions`
  → the pickers). Never write `seesAll ? firm : rm_id = me` in a report again;
  a branch-locked head (`reportBranchLock`) gets their branch, an RM under the
  data wall their book. Tables are `ReportTable` (sortable, record links),
  export `ReportExportButtons` (Excel + CSV; `print={false}` after the first
  set on a page), charts `ReportRowsChart`. Silent caps are not allowed: a list
  stops at `LIST_LIMIT` (2,000) and says "N of M".
- **MIS boards** (Growth MIS, Net Sales, SIP Health, Redemption …) share
  `components/reports/board/MisBoardToolbar` and `lib/reports/board/*`:
  periods from India time (never `new Date()` in the browser), month edges as
  India-midnight instants (`tsInIndiaDays`), the branch lock in every API.
  Efforts and the Equity Team board are ONE sheet for the whole firm: a
  branch-locked head gets 403 (`assertFirmWideReport`), on the write side too
  (`/api/equity/inputs`).

---

## Birthday views — who is listed (2027-01-02, every firm)

The header's cake, the bell's "birthdays today", the Clients chips and the lists they open use one rule,
`lib/investors/birthdays.ts`: every current client, **Dormant ones too** (the firm's choice), never one who has left or
died, on India's date; "Past" is 7 days, and a viewer who sees only their own in the cake is sent to `mine=1`. A new
birthday screen uses it. Messages the CRM sends by itself (the daily scan and automations) stay **Active only**.

## Birthday report — one firm only (2026-12-31)

Reports → **Birthday Report** (`/dashboard/reports/birthdays`), Investment Options: switch `birthdayReport` (group Reports;
migration 0466). Current people (`aliveClient`, not deceased, types with a date of birth) whose birthday falls in this month,
or between a From date and a To date picked on calendars (day and month only, so it may cross the new year; a year or more is everyone; a 29 February birthday counts on the 28th in other years): name, mobile, email, date of birth, and **CFE** (the client's RM — the firm's word for it). Code `lib/reports/birthdays*.ts`.
The report access rules apply (own book, RM / Branch filter), a field the licence hides is left out (a hidden date of birth
shows day and month), and the PDF / Excel download (`/api/reports/birthdays`) needs **Bulk export clients** and is audited.

---

## The Workflow Engine

### Graph shape

A workflow is a DAG. Nodes have a `type` (17 supported) and a typed `config`. Edges connect by `id` + optional `sourceHandle` (for branch / loop / wait_for_event multi-out).

Validation in `validateGraph()` enforces: every node id unique; every edge endpoint exists; reachability from `startNodeId`; cycles only through `loop` nodes; branch nodes have edges for every case.

### Execution model

`workflow_runs` is the state-machine table. Each row: `{ status, current_node_id, variables, paused_until, wait_predicate, ... }`. The runner (`executeStep`) loads the run, picks the current node, runs the handler, persists outcome, advances `current_node_id`. A separate worker (`src/workers/workflow-runner.ts`) drives this in a tight loop.

**Idempotency rule:** handlers must be safe to retry. Use the `(runId, nodeId, attempt)` combination as the idempotency key when writing to external systems.

**Versioning:** `workflow_versions` is append-only. `workflows.current_version_id` points at the published version. In-flight runs continue on the version they started with — editing a workflow does not break running instances.

### Adding a new action handler

1. Create `src/lib/workflow/actions/<your_action>.ts` exporting an `ActionHandler`.
2. Add the type + config Zod schema to `src/lib/workflow/schema.ts` (`NodeConfigByType` and the discriminated union).
3. Add the handler to the `handlers` map in `src/lib/workflow/actions/index.ts`.
4. (Optional) update the UI node-style table in `src/components/workflow/WorkflowCanvas.tsx`.

---

## The Comms Pipeline

`dispatch()` in `src/lib/comms/pipeline.ts` is the **only** way to send an outbound message. It runs these steps in order:

1. Resolve template + version (must be `approved`)
2. Render — resolve typed variables, format (INR, dates, etc.)
3. Consent check (per channel × scope) — one rule, `consentDecision()` in `lib/comms/consent-rule.ts` (the firm's decision of 2026-09-29): an opt-out always blocks; marketing needs a recorded granted consent; a transactional / utility message goes out unless the client opted out
4. WhatsApp session window check (for WA only)
5. **Compliance gate** — 11 deterministic rules, blocks send on any `block` finding
6. Insert `communications` row (status `queued`) with consent + compliance snapshot
7. Call channel adapter (AiSensy / Resend / MSG91)
8. Update `communications.external_id` + status + timestamp

Any skip (consent missing, compliance block, WA session not active for marketing) creates a `communications` row with a `skipped_*` status — full audit, every time.

Workflows call `dispatch()` via `send_whatsapp` / `send_email` / `send_sms` actions. Campaigns will call it via a per-recipient fan-out (TBD).

A written email (`composeAndSendEmail`: Write email / Reply on a client or lead,
meeting minutes) can carry files — 5, 10 MB together
(`lib/comms/attachment-limits.ts`), sent base64 in the JSON body, so
`experimental.middlewareClientMaxBodySize` in `next.config.ts` must stay above
them (past it the body is silently cut). Only the names are stored: a failed
mail with files is never retried without them.

### Client-facing CTAs: never link to `system.dashboard_url`

`{{system.dashboard_url}}` resolves to the **firm's own login page**. In an
email to a CLIENT it is a dead end — they cannot sign in. Use the per-recipient
link tokens instead:

| Token | Lands on | Minted as |
|---|---|---|
| `{{link.risk_profile}}` | `/r/<token>` — the questionnaire | `risk_profile` share token, 21 days |
| `{{link.feedback}}` | `/f/<token>` — the 0–10 NPS form | `feedback` share token, 30 days |

`src/lib/comms/client-links.ts` fills these, plus the recipient's own
`risk.*` (category, score, what the band means, review date) and
`suitability.*` (equity exposure vs the profile's band, and the schemes driving
a breach). It runs inside `dispatch()` only when the template body actually
references one of those namespaces, so an ordinary send mints nothing. A live,
unused token for the same (subject, kind) is REUSED — otherwise a reminder
email would silently invalidate the link sitting in the first one.

### Branding an email: logo and sign-off

Both are automatic, from data the firm already holds:

- **Logo** — the `logo` block (or, with no such block, an auto-logo at the top)
  draws `tenants.logo_url`. The pipeline makes it absolute before sending;
  Gmail and Outlook cannot load a relative `/…` path. No logo on the tenant
  means the block renders nothing rather than a broken image.
- **Sign-off** — the `signature` block draws the RECIPIENT'S relationship
  manager: their uploaded signature image (`users.signature_url`, set in
  Settings → Profile), then name, designation, phone/email, and the firm with
  its ARN. Every line is optional and simply omitted when absent, so a user who
  has uploaded nothing still gets a clean typed sign-off. The pipeline fills
  `investor.rm_name` / `rm_designation` / `rm_email` / `rm_phone` /
  `rm_signature_url` in `loadInvestor`.

Prefer the block over hand-writing "Warm regards, {{investor.rm_name}}" in a
text block: the block also carries the image and contact details, and one
template then signs correctly for whichever RM owns the client.

### The firm's introduction: `{{firm.*}}`

Settings → Email introduction (`tenants.email_intro`, migration 0246,
`src/lib/firm/email-intro.ts`, 2026-10-26) holds what a firm says about
itself: `firm.company_intro`, `firm.services` (one per line, sent as
bullets), `firm.office_timing`, `firm.mission`, `firm.founder_name`,
`firm.founder_designation`, `firm.founder_photo_url` (an uploaded image, made
absolute on send) and `firm.founder_intro` — plus up to 20 fields the firm
names itself, each `{{firm.<slug of its name>}}` ("Awards" → `firm.awards`).
`dispatch()` fills them on every send, the designer preview uses the firm's
own values once it has any, and the designer's picker lists the firm's own
fields under "Firm introduction".

- **A blank field is absent, not empty.** Give a block `showIf: "firm.mission"`
  (the designer's "Show this block" control) and it drops out of the email —
  heading and text together — for a firm that never wrote one. An image whose
  URL resolves to nothing draws nothing.
- **The new-lead welcome uses all of it** (`leadWelcomeBody` in
  `lib/templates/starters.ts`, template keys `lead_welcome` /
  `lead_welcome_referral`, sent by the "Welcome email to a new lead"
  automation). Migration 0246 moved every firm's UNEDITED copy to it as a new
  version; a copy the firm had edited was left alone. Changing the body later
  needs its own upgrade migration in the same shape (point the drift check in
  `tests/firm-email-intro.test.ts` at it) — never edit an applied one.

Two constraints worth knowing before authoring a template:

- **Merge values are HTML-escaped.** A token carrying markup (`<li>…</li>`)
  prints its own tags to the client. Emit plain text and let the block do the
  formatting. A value typed over several lines keeps its line breaks.
- **Every public form path needs a `PUBLIC_PATH_PREFIXES` entry** in
  `src/middleware.ts`, or the link 307s the client to `/login`.

### Emailing a client about ONE record — a rejected SIP, a switch / STP / SWP

An **Email** button on SIP Rejections (rows still being worked) and on the
Transactions screen (processed switch / STP / SWP rows) posts to
`POST /api/investors/[id]/record-email` (`{ kind, recordId }`). The values come
from THAT record (`lib/comms/record-email.ts`), not the template's auto-fill,
which reads the client's most recent transaction. A value the record lacks is
sent as "—": `dispatch()` treats a blank caller variable as "not supplied" and
fills it from the newest record, which would print another record's folio.

- The emails are the designer starters `sip_rejection` and `switch_stp_swp`
  (`RECORD_EMAIL_TEMPLATE_KEYS`), installed as the firm's own approved templates
  the first time they are used (`installEmailStarters`); a template the firm
  archived is left alone. A transactional email, so it goes unless the client
  opted out, through the compliance gate, from the RM's own mailbox when
  connected. The key is stable for ten minutes, so a double click sends once.
- A switch confirmation is refused unless the transaction is processed /
  successful; a SIP-rejection email unless the rejection is open (pending,
  client contacted, bank or mandate issue).
- **A workflow's email step installs these too** (`ensureEmailStarter`, in
  `send_email`) — only these two and the old names in `EMAIL_STARTER_ALIASES`
  (the "SIP rejection follow-up" recipe once named `sip_rejection_mandate_expired_email`,
  a template that never existed; a firm's installed copy keeps that name). An
  explicit list, never "any starter": what installs here is approved with nobody's
  sign-off. The recipe now passes the triggering rejection's scheme / amount /
  reason / date.
- Recipe `defaultTemplates` are NOT installed anywhere: the recipe's WhatsApp
  templates still have to exist in the firm for its WhatsApp steps to send.

### The suitability note for a client with no portfolio value (2026-12-07)

`suitability_review` quotes the client's equity share, so dispatch() refuses it when the CRM cannot work one out.
For a client with **no portfolio value** (new client, or a transaction the registrar file has not brought in), choosing
a template that quotes `suitability.equity_pct` in either send dialog opens `SuitabilityDetailsDialog`: the schemes
(Scheme Master lookup, or a name typed by hand), with optional type, amount and date, go into THAT template as the send's
variables (`/api/comms/email-thread`). **The template is never swapped or reworded** (the owner's instruction — a separate
template was tried and removed the same day). **The equity % is never typed** (the owner, 2026-12-07): `equityShare` works
it out when every scheme is from the master, has a known class and an amount; otherwise the send carries
`suitability.omit_equity` and dispatch() drops that table row (`withoutEquityRows`). The risk category and usual range come
from the record; with no profile on file nothing is sent.

**`{{client.name}}`** (and any `{{client.<field>}}`) is the person the message goes
to — the same record as `investor.*` / `lead.*` (`resolveOne`, `lib/comms/tokens.ts`),
so the CRM's own WhatsApp templates (document collection) and a firm's hand-made
ones greet the client by name.

### Adding a new compliance rule

Append a function to `ALL_RULES` in `src/lib/comms/compliance.ts`. Each rule is `(ctx) => ComplianceFinding[]`. Severity `block` stops sends; `warn` shows in UI but allows; `info` is logged.

---

## Self-serve onboarding — from a price to the first clients

`/pricing` (`PricingFlow`) → account + Razorpay → the setup wizard → "Start
here". The owner's "smooth onboarding" request of 2026-11-18 (migration 0269,
columns only) added the pieces below. Shared words and links live in
`lib/onboarding/messages.ts` — never retype them on a page.

- **Resume a quote.** `GET /api/public/pricing/quote?quote=&t=` takes the
  quote's claim token OR the follow-up email's resume token
  (`pricing_quotes.resume_token_hash`; only hashes are stored) and RE-PRICES
  from the saved AUM and users with today's settings (`resumeQuote`, pure) —
  a price is never honoured because it was shown. A converted quote answers
  409 `converted` and the page points to sign-in. The page keeps
  {quoteId, token, form, step} in sessionStorage (never the password) and
  strips the token from the address bar.
- **Email already an account** is caught at step 1 by the quote API with the
  same `emailInUse` check sign-up uses, after the per-email rate limit
  ("An account with this email already exists." + Sign in instead).
- **GSTIN → state**: `stateFromGstin` fills the state; `gstinStateMismatch`
  is the ONE rule for the field error and the sign-up API's refusal (on
  `state`). Both in `lib/legal/gst.ts`.
- **Follow-up — OFF since 2026-12-24** (the owner's request; do not
  reschedule it). `lib/onboarding/quote-followup.ts` is kept but nothing calls
  `runQuoteFollowups`. It was built so that: a quote ≥ 24 h and < 7 days old, never converted, whose email is not a
  sign-in, gets ONE email (packages, resume link, WhatsApp, "you asked for a
  price" footer). One per person — the newest quote; `followup_sent_at` is
  stamped in the send's transaction, so a failed send retries and a sent one
  never repeats. Aina Admin → Pricing quotes shows New / Followed up / Firm
  created (unpaid) / Paid (`quoteStage`).
- **Mobile code** (`lib/onboarding/mobile-otp.ts`,
  `/api/public/pricing/mobile-code` + `/mobile-verify`): only when
  `MSG91_AUTH_KEY` and `MSG91_OTP_TEMPLATE_ID` (DLT; variable
  `MSG91_OTP_VAR`, default `var1`) are set. State lives on the quote (hash,
  10 min, 5 tries, 60 s between sends, 5 sends). Unconfigured, MSG91 down, or
  the buyer skips → carry on unverified with a server log. NEVER make it
  block a sign-up. `users.mobile_verified_at` is copied from the quote.
- **Never paid ≠ lapsed.** `LicenseState.neverPaid` (online firm, pending,
  no payment): the layout says "Finish your payment to open your CRM" + Pay
  now, and not as a banner on Billing (Billing says it). Renew wording is
  for paid firms whose licence lapsed.
- **Start here** (`components/onboarding/StartHere.tsx`): the wizard's last
  step and `/dashboard/welcome` (where the first completion lands) — import
  clients (the one primary action), invite the team, book the onboarding call.
  The call link is `onboardingCallUrl()`: `ONBOARDING_CALL_URL` (https only),
  else WhatsApp with the agreed first message; it is server-side, so pages
  pass it down as a prop. Also in the welcome email and the checklist.
- **"Get set up"** (`SetupChecklist`): four core steps with a progress bar;
  positions and the operations manual under a collapsed "Later". Same data
  checks; it disappears when all six are done.
- **Stalled firms** (`lib/onboarding/stalled.ts`): first tax invoice ≥ 3 days
  old and no clients. Aina Admin → Pricing → Stalled onboarding lists them
  (owner email / mobile) for a call. The automatic "Need a hand importing your
  clients?" email is OFF since 2026-12-24 (the owner's request); nothing calls
  `runStalledNudges`.
- Every new email path logs and returns when SMTP is missing — never a 500,
  never a stamp for an email that did not go.

---

## Opportunities — an existing client wants another product

A LEAD is a new person. An existing client asking for insurance, a new SIP,
NPS or an FD is an **opportunity** on their client record (`client_opportunities`,
migration 0224) — never a new lead, which would duplicate the person and fail
at conversion on the PAN. Code: `src/lib/opportunities/` (products · stages ·
journey · access), APIs under `/api/investors/[id]/opportunities` and
`/api/opportunities/[id]` (+ `/advance`, `/sync`), UI `OpportunitiesPanel` on
the client page's Overview tab.

- **Several can be open for one product** (the firm's request of 2026-11-07,
  migration 0259 dropped the unique index): a second SIP, a top-up, another
  policy. The New opportunity dialog marks a product "one already open" but
  still lets it be picked. `createOpportunity` never makes the same click twice
  (the same person's opportunity for that client and product within a minute is
  returned), and an automatic caller passes `reuseOpen`. `onProductBooked` wins
  the OLDEST open one. A journey's facts count only what happened since THAT
  opportunity opened, so a second one starts clean — though one transaction after
  both opened can answer both. Products are the Cross-sell vocabulary plus "other"; creating one marks
  the product "Interested" on the Cross-sell card, winning marks it "Held with
  us", and the owner gets a follow-up task (closed with the opportunity).
- **The journey is a blueprint** (subject_type `opportunity`, module
  `opportunities`): identified → discussion → suitability → proposal → accepted
  → the product branch (MF: transaction → review → RTA data check; insurance: proposal form →
  underwriting → issued; general: executed) → won. Lost from any open stage,
  with a reason and an optional revisit task. **KYC, UCC and mandate are not
  steps** (removed at the firm's request 2026-10-17, migration 0251 — they are
  client onboarding); do not put them back. They remain a gate on
  Transaction placed.
- **Skips**: a stage the client already satisfies (a current risk profile or
  needs analysis, a sent / accepted proposal, a recorded transaction or
  policy) is passed automatically with a history remark. The
  people steps (identified, discussion) are never skipped — except when a
  proposal has been shared, which proves they happened.
- **Gates, never bypassed**: an MF proposal needs a client-CONFIRMED risk
  profile signed in the last 12 months (a provisional, age-suggested one does
  not count) — **except for a MINOR** (2026-10-30, `isMinorClient` in
  `lib/investors/type-rules.ts`; `Facts.riskExempt`, `ProposalSnapshot.riskExempt`):
  a minor goes to the proposal without a profile of their own, in the journey
  and in the proposal send route, and no other client type is let off; an insurance quote needs a recorded needs analysis; an MF
  transaction needs KYC, a UCC and, for a SIP, a mandate covering it.
- **Entry points**: "New opportunity" on the client page, the Cross-sell
  card's opportunity chips, and the new-lead form — `check-duplicate` also
  matches existing clients and offers "Start opportunity" (a client outside the
  viewer's book is reported only as "already a client", no name or RM).
- **Proposals**: `proposals.opportunity_id` links a proposal to the
  opportunity it answers; the proposals module calls
  `onProposalEvent(tx, tenantId, proposalId, "sent" | "accepted" | "declined")`.
- **Reporting**: the Owner Dashboard's
  Cross-sell card (`lib/metrics/opportunities.ts`) — products per client counts
  what the records prove (AUM → MF, in-force policy → its line, live FD → FD /
  Bonds / NCD) plus the card. The Pipeline Board (`/dashboard/pipeline-board`)
  was removed at the firm's request on 2026-10-02 and redirects to Leads —
  do not restore it.
- **The Opportunities module** (`/dashboard/opportunities`, sidebar Clients,
  2026-10-02): every opportunity the viewer can see — access follows the
  client (`investorScopeSql`) — on a board by journey step (the five people
  steps, then one "Processing" column for the product branch, then Won /
  Lost) or as a list, with filters and the headline figures (open, follow-ups
  overdue / today / not set, won this month). Loader `lib/opportunities/board.ts`.
  Each opens `/dashboard/opportunities/[id]`, where the journey runs: the same
  `OpportunityCard` the client page uses, plus history, details (Edit), the
  client and its tasks. "New opportunity" there picks the client.
- **View Timeline** (2026-12-04, migration 0312): the opportunity page's button opens the same popup as a task's
  (`components/common/TimelineDialog.tsx`), over `GET /api/opportunities/[id]/history` (`lib/opportunities/history.ts`,
  wording in `history-format.ts`; access = the opportunity's). It merges the opportunity's own creation and edits
  (`opportunity_history`, written by the `client_opportunities_record_history` trigger — never by application code),
  every stage move with its remark (`blueprint_stage_history`) and its tasks' creation / status / due date / assignee
  changes (`task_history`; never comments or remarks). "Opportunity Opened" says where it came from (`source`;
  the new-lead form's link carries `from=enquiry`, else a link with a product reads as the Cross-sell card). To track another column add it to the trigger in a NEW migration
  and to `history-format.ts`. Field edits made before 0312 are not itemised; the popup says so. A write path with no
  signed-in `app.user_id` reads as "System" (`actAs`).
- **Delete** (2026-11-25, `lib/opportunities/delete.ts`, `DELETE /api/opportunities/[id]`, `POST /api/opportunities/bulk`):
  the trash button on the opportunity page and the list's selection bar (Business Entries' pattern). It removes the row for good
  and tidies what it left: open tasks cancelled, the expected inflow it waited for cancelled, a proposal kept but unlinked
  (`opportunity_id` NULL), the journey (blueprint instance + history) removed, audited `opportunity.delete`. Who: anyone who can work
  opportunities, on what they own or opened — a firm-wide viewer (`investor.view.all`) or owner on any they can see. The Cross-sell
  flag is left as it is. Use `cancelled`/Lost for "did not happen"; delete is for records made by mistake.
- **Proposal approval, then transaction review** (2026-10-16, migration 0239).
  The step after "Client accepted" is gated on the client having APPROVED the
  proposal (`AFTER_ACCEPTED` in stages.ts); until then the journey waits, and
  `onProposalEvent("accepted")` moves it on by itself. An MF journey now ends
  Transaction placed → **Approve / reject transaction** (`txn_review`) → Won,
  and is never skipped or advanced generically: `decideTransaction` /
  `POST /api/opportunities/[id]/transaction-review`. Approve wins the client and
  creates a "client won" task (`meta.wonOpportunityId`, so closing does not
  complete it); reject needs a reason, returns to Transaction placed with a fix
  task, and the rejected transaction no longer counts in `loadFacts`.
- **Each step asks for what it needs** (2026-10-17, migration 0250,
  `lib/opportunities/steps.ts`, `POST /api/opportunities/[id]/step`,
  `StepActions.tsx`): Need identified → Log call (no answer stays, with a
  retry date) or Schedule meeting (made through the Meetings API, linked as
  `meeting_id`; completing it in Meetings moves the journey on); Discussion →
  Meeting done / Reschedule; Client accepted, Order placed (amount, date,
  order no.), and the insurance and general steps each record their facts in
  `step_details`. Back-office steps can be handed to an operations person
  ("Assign to operations": a task with `meta.opportunityStepOf`, not the
  follow-up). Every pop-up offers the next follow-up date and no notes box.
  Gates still apply.
- **RTA data check** (2026-10-19, migration 0240). Approving an MF transaction
  no longer wins the client: it moves to `rta_check` and creates a high-priority
  task (`meta.opportunityId` + `rtaCheck: true`) to check the transaction against
  the RTA data, assigned to whoever the approver picks in the Approve dialog
  (default the opportunity's owner; the assignee is notified) and due the day they
  choose (default tomorrow). **Won** is gated on that task being completed (`gateFor("won")`);
  the "client won" task is created at that point (`createWonTask`). The gate's link opens that
  task itself (`/dashboard/tasks/<id>`), and at the RTA data check step the card offers
  **Complete RTA data check** (`Prerequisite.completeTaskId`), which completes the task through
  the ordinary `PATCH /api/tasks/[id]` so it reads completed in the Tasks module too.
- **Follow-ups ARE tasks.** An opportunity's next follow-up is its earliest
  open task with `meta.opportunityId` — there is no column. The follow-up date
  chosen at creation is the first task's due date (10:00 IST; default two
  days), and `setFollowUp` (PATCH `followUpOn`) moves the open one or creates
  one. Completing the task clears it; an open opportunity with none reads
  "No follow-up set".
- **"Later" — the client wants it, but not yet** (2026-10-07, migration 0231,
  `lib/opportunities/later.ts` + `later-core.ts`). "After Diwali", "in three
  months", "when my FD matures": the opportunity is PARKED — still open (one
  open row per product holds; Cross-sell still says Interested) with
  `parked_at`, `revisit_on`, `parked_reason`, `park_count`. Its open tasks end
  and ONE reminder task (meta `revisit: true`) falls due 7 days before the
  revisit date for MF / other, 15 for insurance. Waiting for MONEY records an
  expected inflow (`expected_inflow_id`) whose own reminder task is that
  reminder — never two. A reminder 3 days overdue notifies the client's branch
  head once (task reminder scanner, `escalateOverdueRevisits`). Resume, moving
  the journey on, or a proposal being shared brings it back; the Opportunities
  board has a "Later" column and tile. Started from the card ("Client wants it
  later") or the New opportunity dialog (Now / Later). Diwali dates are a
  table in later-core — add the next year as the calendar rolls on.

## An accepted proposal finishes its tasks (2026-12-16)

`closeProposalTasksOnAcceptance` (`lib/proposals/accepted-tasks.ts`) completes the "Proposal shared" task (and an open
change-request or "declined" task, on this version or one it replaced) and comments on it: India date and time, the client
(link) or the team member / workflow rule acting for them, and the client's name, email and PAN (whole, unless the licence
hides it). Called by the client link, the CRM status change and the workflow rule; **a new way of accepting a proposal must
call it**. Proposals accepted before this were not rewritten.

## Where a proposal is sent (2026-12-25)

A proposal copies the recipient's email and mobile at creation, but while it can still be sent the client's / lead's record
decides (`withCurrentContact`, `lib/proposals/contact.ts`: proposal page, staff PDF, send — which stores what it went to,
so the acceptance code and lists follow). Once answered or superseded the stored values stay. A new path that shows or
sends to an open proposal's contact uses it too.

## Uploading a proposal PDF — a per-firm switch (2026-12-23)

Shah Financial Services. Firm switch `proposalPdfUpload` (group Business; on for ARN-173086 by migration 0410, which also adds
`proposals.uploaded_pdf`). Proposals → **Upload PDF** (`UploadProposalButton`, `POST /api/proposals/upload`, `proposal.write`, PDF only,
8 MB) makes a draft proposal for a CLIENT whose document is the uploaded file (`lib/proposals/uploaded-pdf-core.ts`), and files a second
copy on the client's Documents. It is an ordinary proposal (statuses, send, client approval page); the staff PDF route, the public PDF
route and the email attachment all return the uploaded bytes — **a new way of serving a proposal PDF must call `uploadedPdfBytes`
first**. No builder: Edit / Revise are off (a changed PDF is a new proposal). The suitability note is OPTIONAL for an uploaded PDF (the firm's
choice, 2026-12-25; built proposals still require it), the risk-profile gate cannot apply, since the CRM does not read the file, and
the compliance gate scans only the email text.

## A lead's PAN (2026-12-10)

`leads.pan` (always existed, indexed) is now typed on New lead (always visible, right after Email — not under "Add full details") and shown / edited as **PAN** under Lead
details. Optional, but one that is typed must be a real PAN (`lib/leads/pan-field.ts`, used by the form, the edit panel and both
APIs — `normalizePan` alone turned a typo into "no PAN" silently). Blank clears it. Convert uses the PAN typed in the dialog, else the
one on the lead (`/api/leads/[id]/convert`); the lead page's dialog starts with it. The Leads board does not carry the PAN, so its
drag-to-Won dialog still asks for it.

## Lead → client — PAN and minors (2026-12-08)

Dragging a lead to Won asks for the PAN, **except for a minor** (the dialog's Client type, started from the lead's type;
`lib/leads/conversion.ts`). The lead page's and the app's Convert already took no PAN. The convert route files a minor as
Add client does: `is_minor`, Single holding, their own PAN stored `MINOR:<PAN>`; a PAN a client already holds (the
guardian's) is refused. No guardian is linked at conversion — it is added on the client record.
**Lead type** (`leads.lead_type`) is shown and edited under the lead's Details ("Lead details"); both web convert dialogs
start on it, so mark a child's lead Minor there.

## Client categories — the firm's own list (2026-12-09)

A client's **Client category** (`investors.client_category`) is a short CODE from the firm's list. Settings → Master settings →
**Client Categories** (`master_values`, type `client_category`; key = the code, label = the name shown; migration 0329 gives every
firm A–D) lets a firm rename, switch off, **add** and **delete** categories. Switching off hides it from pickers (clients keep it,
and the picker still shows it while a client holds it); delete is refused while any client holds the code (`clientsInCategory`)
and for the last one. A firm with no rows at all reads as the four defaults. The master used to hold client TYPES that nothing read; 0329 removed them.

- `lib/investors/client-categories.ts` (pure: codes, names, the picker's choices) and `client-categories-server.ts` (the read,
  `resolveCategory` — what every writer calls to accept a code: client PATCH / POST, bulk "category" and "Update a field", the
  Excel import). Client components not handed the list use `useClientCategoryOptions()`. A new picker or writer must use these,
  never a literal `["A","B","C","D"]`.
- **Limit**: the dashboards' category cuts, the segment / workflow filter catalog (`enumValues`) and the Zoho import are still
  written on A–D (+ none). A category added beyond those is stored, shown, filtered and bulk-set on the Clients screens, but has
  no cut of its own on a dashboard. The compact badge in the Clients list, the side peek and exports show the code.

## Client profile card — the whole address (2026-12-21, one firm only)

Shah Financial Services. Firm switch `clientProfileFullAddress` (group Clients; on for ARN-173086 by migration 0392): the profile card at the left of a
client's page draws the whole address (lines, city, state, pincode, country; `profilePlace`, `lib/investors/full-address.ts`) where every other firm
reads "City, State". Only that line changes; the Details card, edit, export and the licence's address hiding (`showAddress`) are as before. The page reads
the switch from `license.featureFlags`. Never a tenant id.

## Working faster on a list — the Zoho-style tools

Ten things taken from Zoho CRM (2026-12-24). Each has one home; extend that,
never copy it into a page.

- **Quick view** (`components/common/QuickViewPanel.tsx`, data from
  `GET /api/quick-view/[lead|investor]/[id]` → `lib/quick-view/load.ts`): the
  side panel of a Leads or Clients row — Overview, Notes, Tasks, tags and ‹ ›
  through the list. Its two icons sit beside the NAME (`RowPeekButtons`); in
  the Actions column they were off the screen.
- **Previous / next on a record** (`lib/list-nav/core.ts`, `ListNavMemory`,
  `RecordPager`): the list writes its ordered ids to this browser tab, the
  record page walks them. A list's ORDER BY must end in `id`, or the pager and
  the pages disagree.
- **Tags** (`lib/tags/`, `/api/tags`, `components/tags/`): the existing
  `tags` columns on leads and investors. "NRI" and "nri" are one tag. They
  follow a lead into its client and both records of a merge (undo included),
  and are a field of the advanced filter ("is" picks whole tags from `/api/tags`; `listSql` in the catalog). The suggestion list has a delete icon
  for the Owner / Admin only (`mayDeleteTags`; `DELETE /api/tags`): it takes the
  tag off every lead and client, trashed ones included.
- **Chart view** (`?view=chart&by=&measure=`, `lib/list-charts/`,
  `ListChart.tsx`): a chart of the SAME filtered list. A bar opens the rows it
  counts, so a new grouping needs a filter that selects exactly them; a group
  with no such filter gets no link. Never remembered as the person's view.
- **Keyboard shortcuts** (`lib/shortcuts/core.ts`): one table, read by the
  keys and by the `?` list. Only pages the person can open are offered.
- **Signals** (`lib/comms/signals.ts`): an email opened or its link clicked
  tells the person who sent it, once per email and kind. Opens are only known
  for mail sent through Resend.
- **Booking link** (`/book/<token>`, `booking_pages`, `lib/booking/`): each
  person's own page, switched on in Settings → Profile. A booking goes through
  `createMeeting` (`lib/review-meetings/create.ts`), the same path as the
  meeting form. It is linked to a client or lead only when the page's owner
  may open that record.
- **Approvals** (`/dashboard/approvals`, `lib/approvals/load.ts`): everything
  waiting for the viewer. It decides nothing itself — each button calls the
  module's own route — and shows only kinds the viewer may approve.
- **Conditional custom fields** (`custom_field_definitions.show_when`,
  `lib/custom-fields/visibility.ts`): "Show only when". A hidden field keeps
  its saved value and is never required.

## Custom fields — edit, and sections (2026-12-09)

Settings → Custom fields: a field can be **edited** (label, options / currency, required, section — its type and key stay,
since stored values hang on them) and put under a **section** (`custom_field_defs.section`, migration 0333; blank = "Custom
fields"). The client / lead page and the Add forms draw one card per section, titled by its name (`groupBySection`,
`components/common/CustomFieldInputs.tsx`); the values are still one bag per record. A section exists while a field is in it
(no separate table); renaming one is `PATCH /api/settings/custom-fields` `{ entity, from, to }`. Sections show in the order their
first field appears.

**Family (lookup)** (2026-12-21, every firm): a field type that searches the Families module (`FamilyFieldPicker`, over `GET /api/families?q=`, so the
viewer's Families access applies) and keeps the family's CODE (its name when it has none) as plain text, so exports, the header, global search and
filters read it like any text field. A Text field can be switched to Family (and back) from its Edit panel — the one allowed type change, since both
hold a string and stored values stay; every other type is fixed. The mobile app has no picker and shows it as a text box.

**Show in Header** (2026-12-10, migration 0339, `custom_field_defs.show_in_header`, `lib/custom-fields/header.ts`): a CLIENT field ticked in Settings → Custom
fields has its value drawn in the client page's header beside the PAN (`label: value`, in the firm's field order; a client with no value for it shows nothing).
Clients only — the box is not offered on the Leads tab and the API ignores it for a lead field; the lead page has no such header row yet.

**Allow Global Search** (2026-12-11, migration 0340, `custom_field_defs.allow_global_search`): a field of either tab ticked here has its value matched by the
Ctrl+K search (`/api/search`), so typing the value lists the client / lead holding it (`customMatch`: `custom_fields ->> key ILIKE`, the key bound as a
parameter, inside the same scope and 4 s timeout as the other arms). Off by default; no index, so tick it for the few fields people actually look up by.

## Referred By — who sent a client (2026-12-08)

`investors.referred_by_investor_id` (migration 0323, backfilled from converted leads), the name kept beside it in
`referral_client_name` (what filters, exports and the client master read). Code `lib/investors/referred-by.ts`;
the client page shows **Referred By** under Referrals (`ReferredBySection`): another client, or a typed name with no link.

- A lead's source "Client Referral" stores `leads.referred_by_investor_id`, so it lists under that client's Referrals;
  **both** conversion paths (convert route, workflow `convert_lead`) pass it to the new client (`referrerFromLead`).
- Referrals also lists clients mapped by hand on their own record (once, even when a lead already shows them).
- **A client picked under Referrals is referred BY the picker** (2026-12-09, `syncReferralLinks`, run by the client POST / PATCH when
  `referrals` is saved; migration 0330 backfilled saved picks): the picked client's Referred By is set only while blank (an existing
  referrer is never replaced) and only for a client the editor can open; taking them off the list clears it while it still points here.
  Such a client shows once, in the manual list, not again as "Mapped on their record".
- Correcting a client's referrer moves it on the lead they came from. A merge carries both directions; erasing the
  referrer clears the link (foreign key), the name stays.

## Referrals and Referred By — details (2026-12-09, one firm only)

Akshar Invest. Firm switch `referralDetails` (group Clients; on for ARN-110756 by migration 0332); a firm without it keeps
the screens above as they were. Code `lib/investors/referral-details.ts`, `referral-relations.ts`.

- **Referrals** (the Edit referrals drawer and the cards): Referred client name (searched by name, PAN or mobile), PAN
  and mobile **read from the person's own CRM record**, never copied, Relationship from a list (`REFERRAL_RELATIONS`; a value
  already on file is kept and offered as entered), and a direct link to the client's (or lead's) profile. Email and Note stay.
  A person typed by hand has no PAN, mobile or link until a client is picked.
- **Referred By** (`ReferredByDetailed.tsx`, button "Add Referred By" / "Edit"): reference person name (search), PAN, mobile,
  Relationship, **Client / Non-Client**. A client is the link alone (`referred_by_investor_id`; PAN and mobile auto from their
  record); a non-client is a typed name with the PAN and mobile kept in `referred_by_pan` / `referred_by_mobile`
  (`referred_by_relation` holds the relationship either way). The PATCH ignores these three fields without the switch.
- **PANs are masked** (`displayPan`) and withheld from anyone whose licence hides PAN or phone; `loadPeopleDetails` returns
  nothing for a person the viewer cannot open. A minor's stored key is never a PAN.

## A general risk-profile link for any client (2026-12-10)

Risk Profiles → **General link** (`/dashboard/risk-profiles/general-link`, `risk_profile.manage`) gives the firm ONE link, `/rp/<token>`
(`tenants.risk_form_token` / `risk_form_enabled`, migration 0338; switch off or replace it as the complaint link), to send to any
client. It is only a front door (`lib/risk-profile/general-link.ts`, `POST /api/public/risk-profile/general`, `GeneralRiskLookup`): the client
types the PAN **and** mobile the firm holds; when both belong to one live client (a merged PAN follows the merge; phone, alternate or WhatsApp
number) they are handed that client's own 1-day single-use `/r/<token>` questionnaire — the same page, scoring, email code and write-back as a
link sent from their record. So the answers update the EXISTING record: a first profile for a client with none, a re-profile (version + 1, the old
response kept in `risk_profile_responses`) for one who has. Nothing is saved at the front door.

- A PAN alone is not a secret: wrong pairs are budgeted per PAN (8 / hour) and per address (20 / hour) and a blocked caller is told to wait; the link
  itself is capped at 600 lookups an hour (a firm sends it to its whole book). Honeypot as the other public forms. Audited `risk_profile.general_link_opened`
  (mode only, never the PAN / mobile).
- A minor is never profiled here (their profile is the guardian's); a non-client is "not found" — leads keep their own per-lead link.
- `/rp/` is in `PUBLIC_PATH_PREFIXES` and `robots.ts`. The front door shows the privacy-notice link; consent is not ticked because it only finds a record the
  firm already holds.

## Risk profile — Save draft

For a client who cannot give the OTP yet: the wizard's review step has **Save draft** (`risk_profile_drafts`,
migration 0373, one per client; `PUT` / `DELETE /api/risk-profiles/draft`). Opening that client's wizard from anywhere
resumes at the sign-off (at the first unanswered question if the questionnaire changed), and Risk Profiles lists the
**Saved drafts**. A draft is not a profile: nothing reads it as one. A trigger removes it once the client signs off by
any route (a staff-typed category, `rm_entry`, leaves it). Web only; the app has no draft yet.

## Leads — buttons by team member (2026-12-08, one firm only)

Akshar Invest. The Leads board AND list show the **Owner / Admin** the Tasks module's "By team member" card
(`components/common/TeamStrip.tsx`, shared): a button per active team member with the number of leads they own; a click
sets the ordinary RM filter (`?owner=`), a second click clears it. Firm switch `leadTeamStrip` (group Leads; on for
ARN-110756 by migration 0321) AND the `owner` role — both, in `lib/leads/team-strip.ts`. Never a tenant id.

- A count is taken over the page's own conditions (search, every filter, quick filters) with the RM filter set aside, so a
  button's number is what its click lists. A new lead filter goes into `conds` BEFORE `beforeOwner` is copied.
- Leads with no owner have no button. Someone no longer active appears, marked "(inactive)", only while leads match.

## Opportunities — buttons by team member (2026-12-08, one firm only)

Akshar Invest, the same card on the Opportunities board and list. Firm switch `opportunityTeamStrip` (group
Opportunities; on for ARN-110756 by migration 0322) AND the `owner` role (`lib/opportunities/team-strip.ts`).

- A button sets the Owner filter (`?owner=`), which matches **owner OR co-owner**, so its count does too
  (`loadBoardOwnerCounts`, `lib/opportunities/board.ts`) and a shared opportunity counts for both people.
- Counts follow every other filter, the Status default (Open) included, and are not cut at the board's 500.
  The headline tiles do not follow filters, as before.
- The gate, the buttons and their links for all three modules are `lib/team-strip.ts`.

## Delete records — one permission for every module (2026-12-16)

`records.delete` ("Delete records (all modules)", the first group under Team Members → Customize Access Permissions) is needed
to delete ANYTHING, on top of the module's own permission (`investor.delete`, `task.edit.*`, `insurance.write` …) — never
instead of it. Every working role has it by default; `viewer` does not; the owner always does. Migration 0355 added it to
every existing custom list (and signs those people in again once), so nobody lost a delete on release.

- **Enforced centrally**: `src/middleware.ts` answers 403 to any `DELETE /api/...` without it, so a new DELETE route is covered
  by doing nothing. A route that deletes no record (cancel, close, archive, terminate, unlink, disconnect, reset) goes in
  `DELETE_EXEMPT` (`lib/auth/record-delete.ts`) with its reason, and in the list in `tests/records-delete-permission.test.ts`;
  one that does both goes in `DELETE_ONLY_WHEN` (business entries and proposals `?mode=delete`, service requests `?permanent=1`).
- **A delete sent as a POST** (a bulk bar's delete / purge / trash, "empty families"; master values too) must call `requireRecordDelete(session)`
  itself; the same test checks every `bulk` route.
- **Screens** hide the control with `useCanDelete()` (`components/common/CanDelete.tsx`). A new delete button must use it.

## Investment amounts and insurance — separate permissions (2026-12-30, every firm)

One firm, two teams: `investor.amounts.view` (AUM, SIP, transactions, holdings, valuations) is its own permission, and
insurance is split into `insurance.view/write`, `insurance.claims.view/write`, `insurance.papers.view` (medical papers),
`insurance.commission.view` and `insurance.quotes.view/write`. By role nobody lost anything: each follows the permission it
was split from, and migration 0433 added them to every custom list. An owner always has them all.

- **A screen or route that is all money** goes in `lib/auth/money-access.ts` (`PAGES` / `ROUTES` / `NESTED`): the middleware
  then answers 403 (API) or shows `/dashboard/no-access`, and the sidebar hides it. Edge-safe, no imports from the database.
- **A screen that is part money** calls `seesAmounts(session)`; a response is blanked with `maskAmounts` (`lib/investors/amounts.ts`).
  Add a new amount's key to `MONEY_KEYS` there, and a new list of transactions to `MONEY_ROWS`.
- **A dashboard widget** with an amount goes in `MONEY_WIDGETS`; a system dashboard built on amounts gets `money: true`.
- **An export column** with an amount or a claim carries `cap`.
- Claims and policies leave the server through `claimForViewer` / `policyForViewer` (`lib/insurance/privacy.ts`): papers,
  diagnosis and commission are dropped for people without the permission. Someone with none of insurance sees only policy,
  renewal date and status on the client page (`loadInsuranceBrief`).
- **An insurance page** is refused in the middleware too (`INSURANCE_PAGES` in `money-access.ts`), so an old link says "no access".
  Protection gap stays open to anyone who may see the client, as before; its AUM column follows the amounts rule.
- A proposal and a discovery form are money pages: one carries the client's holdings, the other their income and assets.
- Guard: `tests/insurance-permissions.test.ts`. It fails when a page or route selects a client's AUM and never asks the rule.

## WCA CRM import — We Care's insurance CRM (2026-12-30, flag `wcaImport`)

Clients → Import → "From WCA CRM" (`lib/imports/wca/`): one JSON file (WCA's `server/export-aina.js`) → a preview with its
totals beside Aina's → import. `map.ts` is pure (types, insurers, status, client matching), `run.ts` writes, in one transaction.

- Clients match by PAN, then by exact name with mobile, date of birth or email agreeing. Never by mobile alone.
- `details.wcaId` marks a row: a second run adds only what is new and brings WCA's changes forward, except on a row
  edited here (`updated_at` moved). A policy the firm had already entered (same client and number) is left as it is.
- WCA keeps one payment's premium; `annual_premium` is annualised. A renewed policy is `matured`, never `lapsed`.
- One number and period can be two records (cancelled, then issued again): only a full copy counts as a repeat.
- Guard: `tests/wca-import.test.ts`.

## Insurance mails — each with its own switch (2026-12-31, flag `insuranceMails`)

Settings → Insurance mails (`lib/insurance/mails/`): what the CRM sends by itself about insurance. `core.ts` lists the mails
and alerts, `templates.ts` their starting wording (the firm edits its own copy under Message templates), `scan.ts` sends
what is due, called by the task reminder scanner.

- Every switch starts off and keeps the moment it was turned on: nothing from before then is mailed.
- A row in `insurance_mail_log` is written BEFORE a mail goes (unique per mail, record and `stamp`), so none goes twice. A
  new mail needs a stamp that changes when it should go again, such as the due date.
- Imported records (`details.wcaId`) get renewal mails, never "claim registered". A policy with `renews_here` false gets none.
- "Settled" is read from the audit log, so editing an old settled claim mails no one.
- "Papers still needed" reads the claim's `pendingDocuments`: every 3 days, 5 times for one list, a changed list starts again.
  It waits 3 days after an insurer's query, as the team tells the client of that by hand.
- Trip mails use `details.tripStart` / `tripEnd`, else the policy's own dates; a yearly policy's end is not a return.
- A mail written on another insurance screen (quotes, proposal, policy, claim) goes through `composeAndSendEmail` with
  `about: "insurance"`: the insurance line under it, no mutual fund line, no ARN. List a new one in `SCREEN_MAILS` (core.ts).
- **The name on anything about insurance comes from `lib/insurance/brand.ts`**, never from the firm's profile: We Care's insurance is
  We Care Assurance, its mutual funds We Care Freedom Wealth. The name, address and logo are `insurance_issuance_settings.letterhead`;
  with no name there the firm's own stands. Mails to an insurer use `insuranceSender`, PDFs and client forms `loadInsuranceBrand`,
  a template mail is about insurance when its footer says `about: "insurance"`. With a name but no logo, no logo is shown.
- "Quote received, with thanks" goes to the INSURER (`to: "insurer"`), at the addresses on the quote; "Quote confirmed" goes to the
  client once the choice is recorded, and again only if the insurer changes.
- Sender: the line's own person (Personal / Commercial), else whoever looks after the record. No mailbox: the mail waits.
- Guard: `tests/insurance-mails.test.ts`.

## Blueprints — a Sidebar Access item (2026-12-12)

Aina Admin > firm > Sidebar Access has **Blueprints** (key `/dashboard/settings/blueprints`, group Clients): off for a firm
hides the journey bar on BOTH the client page and the lead page (2026-12-12: the lead bar was first left visible and the firm asked
for it to go too; the header's "Convert to client" button in `LeadActions` still converts, so nothing is lost) and Settings > Stages & journeys (the settings pages follow the key
through `gatedNavKeyForPath`; the Settings card through `GATED` in `settings/page.tsx`; the bar through `blueprintVisible`,
`lib/blueprints/visibility.ts`). It only hides screens: the journey engine, gates and tasks keep running. The lead page still shows the stage
script and proposal card; only the bar goes. Migration 0347 added the key to every saved firm /
package / team list so nobody lost it; a firm on a saved list now needs it ticked.

## AINA Academy — a Sidebar Access item (2026-12-12)

Aina Admin > firm > Sidebar Access has **AINA Academy** (key `/dashboard/academy`, group Home): off for a firm (or a team member)
hides the menu item AND the pages (`/dashboard/academy/*` follow the key through `gatedNavKeyForPath`, enforced by the dashboard
layout). It was a plain item for everyone before; migration 0348 added the key to every saved firm / package / team list so nobody
lost it. Progress, quizzes and certificates are untouched; only the screens are hidden.

## Team Trainings — the record of what the team is trained on (2026-12-25)

`/dashboard/trainings` (sidebar Team, migration 0417): each training with its
date, trainer, people, attendance, score, certificate and files, and the ones
planned ahead. AMFI's due-diligence questionnaire asks for both (5.3 / 5.4 /
5.11); its two checklist items open this page and verify from it. Code:
`src/lib/trainings/` (entry · access · service · list-filter). Induction (new
joiners' lessons), AINA Academy (learning the CRM) and NISM / EUIN on the team
member are separate.

- **Who sees what** is `trainingScope` (access.ts). `training.manage` (owner,
  compliance, branch head; grantable) keeps the record: the firm, or for a
  branch head their branch's people, changing only trainings they set up but
  marking their own people on any. Everyone else sees "My Trainings": their own
  place and result, never a colleague's, and may add only their own certificate.
  Any query that reads attendees must go through `personVisible`.
- **Marking attendance completes a training**; there is no separate "complete"
  button. It opens on the day of the training. One already held can be saved as
  attended by everyone in one step. A completed training is not cancelled and
  does not move to a future date; a person whose attendance is recorded is not
  removed until it is set back.
- **A repeating training is due** `repeat_months` after it was held, until the
  next one exists (`previous_id`, "Schedule next"). Nothing is created on its
  own, and no tasks are: people get a notification when a planned training is
  added, moved or cancelled, and it is on their calendar.
- **Each tile opens exactly the rows it counts** (`viewCondition`). "This year"
  is the financial year; hours are duration × people who attended.
- **The export is the register**: one row per person per training.

## Evaluation — two checks on your own practice (2026-12-12)

Team → **Evaluation** (`/dashboard/evaluation`, owner and branch head, a Sidebar Access item: key `/dashboard/evaluation`, group Team;
migration 0349 added it to every saved firm / package / team list). Two tabs on one screen, both pure maths in `src/lib/evaluation/`
and both with **Download PDF** and **Copy summary**. Nothing is read from or written to the CRM's data: every number is typed on the screen
(name, ARN and mobile start from the user and the firm). The screen copy is meant to be plain, short English — keep it that way.

- **Cost of your hour** (`cost-of-hour.ts`): yearly income = AUM × trail % + SIP book × 12 × trail % ÷ 2 (a SIP book builds over the year,
  so half a year of trail on average); hour value = income ÷ 12 ÷ hours planned. **Leverage score** = share of the hours entered, weighted by
  how much each kind of work keeps paying once the hour is over (`ACTIVITIES[].weight`, 0 to 1: selling, team and client time high; forms and
  interruptions low). Par = 40 + 10 × log10(AUM in crore), kept 30–85 (100 Cr = 60); bands 0–39 Trapped, 40–59 Stretched, 60+ Leveraged
  (Employee / Operator / Owner). The weights and the activity list are this CRM's own judgement, written down so they can be argued with;
  the income and hour-value figures match the reference sheet.
- **Goal to effort** (`goal-to-effort.ts`): new SIP to add = (target − today) + stoppage % × average of today and target × years; AUM to raise =
  (target − today × (1 + market %)^years) ÷ (1 − redemption % × years); meetings = clients × meetings per client + deals × meetings per deal;
  per week = meetings ÷ (years × working weeks); RMs = per week ÷ (meetings per RM × sales share), rounded up (a whole figure is not tipped
  over). Tough / your / good cases and the six "what cuts the effort" changes are the same model with one thing moved
  (`SCENARIO_SHIFTS`, `LEVERS`). Redemption × years of 80% or more cannot be worked out and says so, never a wrong number.
- **Both are pinned to the reference sheet's example** (`tests/evaluation-goal-to-effort.test.ts`: 821 a week, 55 RMs, 108 / 55 / 24 for the
  three cases, the six changes; `tests/evaluation-cost-of-hour.test.ts`: ₹77.25 L, ₹4,877 an hour, score 84, par 60).
- **The PDF** is the shared calculator PDF (`POST /api/calculators/pdf`, firm letterhead), built from the worked-out result by
  `pdf-blocks.ts` — never read back from the screen. A calculator's PDF carries that renderer's standard "illustration" footer.

**Diagnostic** (2026-12-12, third tab; no new Sidebar Access key, so no migration): two levels. **Level 1** is the 20-scenario check "Is your practice
automatic, partial, or still running on memory?" (`diagnostic.ts`, `Diagnostic.tsx`): title page (name, firm, Begin, **blank copy PDF**), one
scenario at a time saved in `localStorage` only (`aina.evaluation.diagnostic.level1`; nothing is written to the CRM), a result and the **filled copy
PDF**. 7 client management / 7 task management / 6 business data scenarios (Q20 "The SIP Health Check" is the firm's own). Each option is worth
1–4 points (4 = a system does it, 1 = memory; D is best except Q11, where "my team runs it without me" is best). **% automated** = (points above
the minimum of 1 per question) ÷ (3 × questions), per system and overall — this reproduces the firm's sample (25/28 → 86%, 22/24 → 89%, 75/80 →
92%; `tests/evaluation-diagnostic.test.ts` pins it). 75%+ Fully automated, 40–74% Partly automated, below 40% Running on memory; the points and
cut-offs are this CRM's own judgement, in `diagnostic.ts`. The result screen is its own look (`DiagnosticResult.tsx`: gauge, one card per system,
"where the practice leans most on memory" grouped by system — answers worth 1–2 points), not a copy of the reference screenshot. **Level 2** (2026-12-12) is the
same check with all 60 scenarios, 20 in each part (`diagnostic-level2.ts`, `QUESTIONS_L2`; Level 1's 20 are among them, word for word in the
titles), so a part's score rests on 20 answers (80 points a part, 240 in all). It has its own title page, blank PDF, one-at-a-time screen
(progress dashes are not buttons at 60 — Back steps one at a time), result and filled PDF, and its own `localStorage` key
(`aina.evaluation.diagnostic.level2`). One engine serves both: `scoreDiagnostic`, `cleanAnswers`, `questionsOf` etc. take the question list
(Level 1's by default), `makeQuestions` numbers a draft list, and the PDF functions take a `level`. The screenshots show only the chosen
option, never the points or the per-scenario system tag (LMS / CMS / RMS …), so Level 2's points are this CRM's own judgement (best answer 4,
doing nothing 1; "The Missing Metric" has no 4, as each of its first three answers names one thing still missing) and weak spots are grouped
by part, not by tag. `tests/evaluation-diagnostic-level2.test.ts` pins the counts and scoring. The PDF uses a new `question` block and `labels` (title, tag, notes, footer) on `renderCalcPdf`, so a
non-calculator report is not headed "illustration" or footed with the mutual-fund disclaimer.

## NSE MF Invest — orders, SIPs and mandates (2026-12-16)

Every firm can connect its own NSE MF Invest (NMF II) member account at
Settings → Integrations → NSE MF Invest (`NseMfCard`): Login User ID, member
code, API secret, license key, UAT / live, then whitelist our egress IP with
NSE and tick "Orders". The same keys serve the KYC check
(`lib/kyc/credentials.ts`, `getNseOrderSettings` is null unless connected AND
orders on). Protocol: NSE's v1.9.8 PDF (see "The v1.9.8 pass" below). Code: `lib/nse/payloads.ts` (pure,
tested in `tests/nse-payloads.test.ts`), `lib/nse/service.ts` (every NSE call),
tables `nse_schemes` / `nse_mandates` / `nse_orders` (migration 0354), the
client page's NSE section (`ClientNsePanel`) and `/dashboard/nse-orders`
(sidebar Business → NSE Orders, `nse.transact`).

- **The v1.9.8 pass** (2026-12-24, migration 0403). Pure rules live apart from
  the calls, so the staff screens, the client login and the server agree:
  - `lib/nse/sip-rules.ts` — NSE's SIP scheme master (`nse_schemes.sip_rules`:
    days, minimum, multiple, instalments, pause). A SIP the scheme does not
    allow is stopped before it is sent, and `earliestSipStart` gives the first
    date NSE takes for that mandate. No rules on file never blocks.
  - `lib/nse/journey.ts` — `orderJourney`: one order → its steps, one plain
    status, who it waits on (firm / client / NSE) and the ONE next action. Every
    screen's button comes from it; never decide a next step from `status` in a
    component. It reads `nse_orders.lifecycle` (ORDER_LIFECYCLE: each holder's
    authorisation, payment, refund; no account number is kept).
  - `lib/nse/readiness-core.ts` + table `nse_client_status` — why a client
    cannot transact yet (authorisation, KYC, FATCA, bank), from
    CLIENT_DETAIL_REPORT.
  - KYC is read through CLIENT_KYC_REPORT (utility/KYC_CHECK is gone in v1.9.8).
    It answers only for clients under the firm's member code: a PAN it has no
    row for is "not found", never a KYC status.
  - `placeOrder` refuses the same order for a client twice within 3 minutes
    (double click, resend after a dropped connection), under an advisory lock.
- **Screens**: `NseRows` (order and mandate rows), `NseDialogs` (UCC, mandate,
  payment) and `NseOrderDialog` are shared by the client page and
  `/dashboard/nse-orders`. A dialog that sends something to NSE stays busy until
  it closes; clearing `saving` before the reload lets a second click send twice.
- **The look** (2026-12-28; `nse-ui.tsx` + the "NSE orders" block at the end of
  globals.css), shared by the CRM and the client login:
  - One order is one `.nse-row` inside an `.nse-list`. The shape follows the
    LIST's width (container query), not the screen: a phone card, the client
    page's stepper with labels, or one line per order. `JourneyBar` and
    `.nse-quick` need an `.nse-list` ancestor.
  - `KindIcon` is an order kind's one icon and colour; `SchemeName` sets the
    plan and option quieter than the fund (`lib/nse/scheme-name.ts`).
  - Kinds are `.nse-quick` tiles, a choice with consequences (pay by, how a
    mandate is approved, which holding) is `.nse-choice` cards, rupees are
    typed in `MoneyInput` (the size in words, one-tap amounts), and a review
    or payment opens on `.nse-total`. Dialogs start on the chosen option
    (`focusChosen`).
  - NSE Orders' tiles say who has to act and for how much (`?who=`), counted
    from the same `orderJourney` as the rows under them.
  - The client card keeps its `#nse` element while loading, or a link to it
    opens the Overview tab instead of Portfolio.
- **The client's NSE UCC is `investors.nse_ucc_code`**, linked by finding it
  on NSE's client master by PAN (the PAN must match). `nse_can_code` is the MFU
  CAN — a different thing.
- **An opt-out of nomination is never assumed.** With no nominee and no recorded
  opt-out the registration form asks (`nominationAsk`), and the API refuses it unanswered.
- **Registering a new client on NSE** ("Register on NSE", `UccRegisterDialog`,
  `lib/nse/ucc.ts`, table `nse_ucc_registrations`, migration 0356): the form
  opens filled from the client master and every coded field is a dropdown.
  CLIENTCOMMON183 sends the 179 keys of NSE's own sample. The full bank
  account is typed once and stored masked (`redactUccPayload`). Success links
  the code, files FATCA for an individual / minor / NRI (an entity files on
  NSE's portal) and fetches the CL_ACT activation link. The code lists (tax
  status, occupation, STATE, relations, declarations) are the exchanges'
  common UCC masters — NSE's PDF does not print them.
- **Orders**: purchase, redemption and switch (transaction/NORMAL, /SWITCH —
  a switch's ref is its switch-out number); XSIP, STP and SWP registrations.
  An SWP's pay-out account is read from NSE, never typed. STP/SWP status
  comes from their registration reports; cancel via STP_CAN / SWP_CAN.
- **Payment** (`payForOrder`): UPI collect, net-banking link, mandate debit,
  or NEFT/RTGS/cheque already made. The bank is read from NSE. NSE's callback
  hits `/api/webhooks/nse-payment/<token>` (the order's random token); the
  body is never trusted — it only triggers `checkPayment`, which asks NSE.
  The 30-minute sync follows open payments through order_lifecycle.
  **A purchase asks for payment at once** (the firm's request, 2026-12-16):
  placing it opens "How will the client pay?" — mode, the client's NSE bank
  (masked), an approved mandate (one whose limit covers the order is
  preselected). NSE's `short_url` from purchase_payment is then THE link the
  client gets (Copy, Email, WhatsApp — `send-link.ts`, `orderLink`): one link
  to approve the order and pay by the chosen method, instead of the bare
  authorisation link, which leaves the mode to the client. "Later" leaves the
  order unpaid and the ₹ button stays on it.
- **A fund has several NSE scheme codes by amount band** (the normal code up
  to ~₹2 lakh, "L1" codes above): `pickPurchaseScheme` moves a purchase to the
  code of the same ISIN whose min / max fit the amount, or stops with NSE's
  limits — NSE otherwise rejects with "Order Amount is less than minimum
  specified for scheme". The scheme picker shows each code's range, and loads
  NSE's scheme list there when the firm's list is still empty.
- **Mandates the client already has on NSE** are imported
  (`importClientMandates`, MANDATE_STATUS by client code) on linking a UCC,
  once a session from the client's NSE card, and on Fetch mandates / Check
  status — matched by mandate id or member number, never duplicated.
- **When NSE accepts an order** (`lib/nse/follow-through.ts`, in the sync's
  transaction, each step in a savepoint): a DRAFT Business Entry is created
  once (`business_entry_id`, `entryDraftFor`), and a purchase / SIP moves the
  client's open MF opportunity from "Transaction" to Operations' review via
  `runStepAction("order_placed")` — never to Won, which waits for the RTA.
- **Sending a link to the client** (`lib/nse/send-link.ts`) goes through
  `dispatch()`: email with the `nse_authorise` starter template, WhatsApp
  with an approved template mentioning NSE / authorise, else free text plus a
  wa.me fallback. NSE's own "resend" is still there.
- **Health check** (`lib/nse/health.ts`, Settings card, owner): every report
  call the sync makes, plus the firm's settings, step by step. Only reports in
  Live. On UAT keys it also proves the end-to-end path: it registers a
  made-up client (`uatTestRegistration`, built through the same
  `draftFromClient` → `uccPayload` a real client takes), files its FATCA, then
  buys a scheme from the firm's list for it and cancels the order at once. A
  UAT client code or scheme typed by the owner replaces the made-up one.
  Nothing is written to a CRM client or order; the result is kept encrypted
  with the keys (`lastHealth`).
- **Linking existing client codes** (`lib/nse/ucc-scan.ts`, page
  `/dashboard/nse-orders/link-clients`, owner, migration 0357): NSE's client
  master is read a week at a time (its limit), a few weeks per request, with
  the cursor kept on the connection so a closed tab resumes. Codes land in
  `nse_ucc_candidates` (no bank account) and are matched by PAN only, at read
  time (`ucc-link-core.ts`): exact → "Link all"; several clients, a client
  with another code, or one client with two codes → a person picks. Every link
  re-checks inside the write and is audited `investor.nse_ucc_linked`.
- **Automation** (`lib/recipes/nse_orders.ts`, six recipes, switched on from
  the NSE card): events `nse.order_awaiting_client` / `nse.payment_pending`
  (once per order, 24 h, orders under a week old — `lib/nse/reminders.ts`,
  run in the 30-minute sync), `nse.payment_failed` / `nse.payment_received`,
  `nse.order_rejected`, `nse.mandate_approved` / `nse.mandate_rejected`. The
  RM is told by notification: auto TASKS are off firm-wide
  (`workflow/actions/create_task.ts`), so an NSE recipe must not use one.
  Event criteria only accept allow-listed fields
  (`filter/event-fields.ts`), which is why each case has its own event kind.
- **The cart** (2026-12-17, migration 0363): New order → Buy takes several
  schemes ("Add another scheme"); each is placed as its own NSE order, then
  ONE "How will the client pay?" covers them all (`payForOrders`, one
  purchase_payment with every order id — max 50, same client code, purchases
  only, a mandate's limit ≥ the LARGEST order, since each order is its own
  debit; `validateBasket`). Every row gets the
  same payment link and token, and `basket_ref` = NSE's basket id. Pay on any
  unpaid order offers the client's other unpaid purchases as "Also pay".
- **SIP changes** (`lib/nse/sip-changes.ts`, actions on a running SIP):
  Pause / Resume (XSIP_PAUSE — a future date before the next instalment; NSE
  skips the next TWO; never a daily SIP; `paused_from`, cleared by the
  tracker two periods later); Top-up (SIP_TOPUP, annual only, whole years on
  the SIP's own day, needs the client's mobile or email, then the client
  authorises on GET_LINK SIP_TOPUP). Step-up is set only when the SIP is
  registered (New order → SIP → "Step up the instalment"; base + one step
  must stay below the mandate's limit). All three live in `sip_changes`.
- **Tracking** (`lib/nse/tracking.ts`, in the 30-minute sync and on Check
  status): a running SIP's next instalment, instalments and money paid, and
  last paid date (XSIP_INST_DUE_REPORT); a purchase's units, NAV, folio and
  date (ALLOTMENT_STATEMENT, 30-day windows); a redemption's pay-out
  (REDEMPTION_PAYOUT_NON_DEMAT — its date is MONTH first). An order is
  re-read at most every 3 hours, purchases / redemptions for 45 days.
  `sipLooksBehind`: nothing reported paid a week past the expected
  instalment — shown in amber, a fact about NSE's record, not a verdict.
  NSE Orders' "Running plans" tab lists these, behind first.
- **Signed forms** (`lib/nse/uploads.ts`, client card → Forms): a physical
  mandate's scan, the account opening form, a cancelled cheque (the bank is
  picked from the client's NSE record and re-read on the server) and a
  non-individual's FATCA form. Types and sizes per form are NSE's
  (`upload-rules.ts`: mandate 5 MB, FATCA 3, account form and cheque 2). The file goes to
  NSE and is NOT kept; `nse_documents` records what was sent (mandate id,
  masked account, PAN last 4) and NSE's answer.
- **An NSE call never runs inside a DB transaction.** The row is written
  `submitting` with a 20-character `member_unique_id` first, then the answer
  is recorded. A lost answer (network, 5xx, unreadable) is `unknown` and the
  30-minute status sync finds it by that id — it is never re-sent.
- **Bank account numbers are never stored or shown**: a mandate on a bank NSE
  already holds sends `bankIndex`, and the server re-reads the account from
  NSE's client master. Only `account_masked` is kept.
- **Who**: `nse.transact` (RM, branch head, back office, ops; owner implicit)
  AND edit rights on that client (`lib/nse/access.ts`). EUIN: typed → the
  client's RM → the firm's default → the tenant's principal EUIN.
- **Worker**: scheme master daily 07:00 IST (`nse-scheme-sync`); order,
  XSIP and mandate status every 30 min in market hours. An approved mandate
  sets the client's `mandate_status` active with the UMRN.
- **Unverified until the first live call**: the PBKDF2 / AES constants of
  NSE's encrypted password, the scheme-master column names
  (`parseSchemeMaster` matches by header words), the XSIP / STP / SWP report
  status words, the UCC and FATCA code values and state codes, the switch's
  GET_LINK id and the SWP amount key (NSE's sample spells it
  `installmenamount`; both are sent).

## Client document upload form — one bank proof, photo optional (2026-12-21, one firm only)

Khushi Wealth Private Limited. Firm switch `onboardingBankProofOneDoc` (group Clients; on for ARN-195636 by migration 0395). On the form behind `/d/<token>`
the Passport-size photograph is optional, and "Bank statement / passbook" and "Cancelled cheque" are ONE required document, "Bank statement / Cancelled
Cheque / Passbook (Last 3 months)" (`lib/onboarding/doc-rules.ts`, pure).

- **Applied where the list is shown or counted, not where a link is minted**: the `/d` page, `computeCompleteness` (the client's document-completeness
  card) and the "you'll need" sentence of the email / WhatsApp (`docsLine`). So a link already sent follows it, and no mint site (send-doc-checklist,
  the client page, client-forms/send) needed a change. A new place that shows or counts the checklist must go through `applyBankProofRules` when the switch is on.
- The vault tag of the merged document stays `bank_statement` (the completeness check looks for it); `cancelled_cheque` is simply no longer asked. Only the
  standard bank label is merged, so a minor's "guardian's bank" proof keeps its own cheque. The server never enforced "required" (the form does), so no
  submit route changed. Not covered: the insurance journey's document list (`insurance-journey-data.ts`) and the mobile app's copy.

## Fresh KYC — Online or Physical KYC

When a client needs a **fresh KYC** ("Register Fresh KYC" / the KYC Registered
step of the onboarding journey), the app asks which KYC the client will do —
**Online** (e-KYC via Aadhaar OTP / DigiLocker) or **Physical** (in-person
verification) — and creates that high-priority task in the Tasks module for the
person picked, due the date chosen (2026-10-26). **KYC Validated** asks nothing:
one click marks the KYC verified and moves on (the firm's correction — a
validated KYC has nothing left to choose).
Lead-backed journeys ask in the step pop-up (`KYC_MODES` in
`components/leads/GuidedStageActions.tsx`, on `kyc_registered`; the engine's
journey task takes the chosen title). Every other client — a direct entry or an
import, whose journey bar is read-only — opens `KycRouteDialog` from the KYC
Registered step (`components/investors/InvestorBlueprintStageBar.tsx`), which
posts the task to `/api/tasks` linked to the client.

## A sole proprietorship is its own client (2026-12-23)

The firm's rule, for every firm: a proprietorship and its owner share a PAN and are TWO clients; each keeps its own
folios, transactions and SIPs, and nothing merges them. `lib/investors/business-record.ts` is the one definition:
the business's record is a `sole_proprietor` client with `dedup_pan` false, so the owner holds the one PAN slot.

- **A bare PAN means the owner** (`clientIdForPan`, `resolvePanClients`); the business stands in only where the PAN
  has no one else. A new PAN look-up must prefer `dedup_pan DESC` or use these.
- **The registrar master import** (`lib/rta/import.ts`) files rows whose tax status is sole proprietorship on the
  business's record (made on first sight, with the owner's RM and branch). A row with no tax status stays with the
  business when it already holds the folio. In feeds, a folio the business holds stays with it (`chooseClient`).
- **A record that already held both** is split by the next master import (or Re-import of a kept one):
  `lib/rta/business-split.ts` moves the history; an owner record named after the business takes the owner's name.
- **Never merged or suggested**: `keptApart` in `mergeInvestors` (every path, manual included), `loadExactPanGroups`
  and `findClusters`. A record wrongly typed Sole proprietorship: change its type, then merge.

## Date of demise — a client who has died

`investors.date_of_demise` (migration 0241), on every client type: the client
form, Add client and the inline edit on the client page. Recording one
(`lib/investors/demise.ts`, called by the investor PATCH / POST in the same
transaction) marks the client **Inactive** (not Closed / Exited — they may
still hold units pending transmission, so AUM keeps counting), **stops** their
Active / Paused / Pending SIPs (remarks "Stopped — client deceased on …") and
**cancels** orders still Pending / Submitted. Processed transactions are the
registrar's history and are never deleted. Audited as `investor.demise_recorded`.
Clearing the date returns an Inactive client to Active; SIPs stay stopped. The
RTA SIP import (`processSipBook`) does not turn a stopped SIP of a deceased
client back to Active. The client page shows a "Deceased" banner.

## Client profile — the Timeline (2026-12-17)

The client page's **View Timeline** button (under Log call / visit, `ClientTimelineButton`) opens the task Timeline's popup over
`GET /api/investors/[id]/history`: when the client was added, every profile change (from → to), documents added or removed,
onboarding stage moves and records merged in (`lib/investors/history.ts`, wording in `history-format.ts`).

- **Written by the database** (migration 0370): triggers on `investors` and `compliance_documents` write `client_history`. Never write
  it from application code. A new profile column goes in BOTH lists of the trigger, in a new migration, and in `CLIENT_FIELD_LABELS`
  (`tests/client-history.test.ts`). Figures the CRM works out (AUM, SIP book, health, last contact) are not tracked.
- The column is `client_id`, not `investor_id`, so merge and the placeholder sweep leave it alone. Rows go when the client is erased.
- PAN is always masked, and a field the viewer's licence hides is left out. Changes before 0370 are not listed (⋯ → Change history has
  the CRM edits).
- **Who** is the signed-in person on every route: `requireSession` notes them (`openActorSlot`, lib/tenant-context.ts) and `withTenant`
  sets `app.user_id` from it, for this and the task / opportunity Timelines. No signed-in person (imports, client links, jobs) reads
  "System".

**Saving over a record that moved on** (same day): the client edit form is never refused because the record changed while it was open.
It sends only the fields edited on it (`lib/investors/form-changes.ts`; review frequency and its days go together, and only the edited
parts of the address are written), so both sets of changes are kept and each has its own Timeline lines. When both changed the same
field the later save wins. `PATCH /api/investors/[id]` writes only what it carries: never send it a whole form again.

## Session ended — a popup, not "not authenticated" (2026-12-18)

When a dashboard call finds the login gone (expired after 8 hours, signed out elsewhere, revoked — the 401 `not authenticated` /
`session revoked` of `middleware.ts` and `requireSession`), `SessionEndedGuard` (mounted in the dashboard layout) opens
"Session ended — please sign in again". It wraps `window.fetch` for this site's `/api/` calls only; which 401s count is
`lib/auth/session-ended.ts` (the sign-in, public, client-login, admin and webhook surfaces never do). **Sign in opens in a new tab**
so the form behind keeps what was typed (the cookie is shared). A form need not handle this 401 itself.

## Find Duplicates — search (2026-12-02)

The search box on `/dashboard/duplicates` (`?q=`, `DuplicateSearch`, matcher `lib/investors/duplicate-search.ts`, pure and tested)
filters the Duplicates and Shared-contact tabs (and Families, by name) on the server; a group stays when ANY record matches and is
shown whole, so Compare & merge still has every record. Name: every typed word, any order. PAN: whole or part (4+ characters), on the
stored value, so a minor's `MINOR:<guardian PAN>:<NAME>` key is found by the guardian's PAN. Mobile: with or without +91 / 91 / 0.
Email: whole or part. Tab counts follow the search; "Merged in the last 7 days" is not filtered.

## A minor at 18 takes their own PAN (2026-12-08)

The PAN of a client filed under the guardian's (`MINOR:<guardian PAN>:<NAME>`) is locked only while they are a minor:
once the date of birth says 18 (`lib/investors/minor-pan.ts`, India date) the edit screen and the API take their own
PAN, never the guardian's, and they stop being a minor. The old key moves to `investors.rta_minor_key`
(migration 0324, raw SQL only): registrar rows still calling them a minor land on the same client
(`canonicalBy`, `lib/rta/client-match.ts`), and a feed row printing the guardian's PAN stays on their folio. No
date of birth = still locked. The guardian link is kept; their risk profile is whatever was last copied.

## A minor's stand-in is not a PAN (2026-12-07)

Merge and folio move ask for a tick when two records' PANs differ. A minor with no PAN stores an import key in
that column (`MINOR:<guardian PAN>:<NAME>`), so one child under the mother's and the father's PAN, or beside the
record made on turning major, was always refused. `panConflict` (`lib/investors/pan-conflict.ts`, pure) is the one
rule: with a key on either side the records are one person when the full name (two words or more) AND the date of
birth are equal; two real PANs, siblings, a missing date of birth, or a "PAN" that is the other record's guardian
keep the warning. Never compare the `pan` column with `!==` for this. After such a merge a registrar row carrying the
retired key lands on the kept client without re-marking them a minor or changing their guardian
(`importRtaFolios` step 6 skips `mappedOnly` keys).

## Moving folios between two clients

Clients list → select exactly two → **Merge** (bulk bar) opens
`FolioTransferDialog`: pick the direction, tick the folios (their schemes are
listed), optionally move their transactions and SIPs, and confirm
(`/api/investors/folio-transfer`, `lib/investors/folio-transfer.ts`; owner /
branch head, merge scope, a PAN clash needs an explicit tick). The unit is the
folio — a folio belongs to one client, so schemes inside it travel with it. To
fold a whole duplicate record away use Merge Clients (`mergeInvestors`).

## Client master PDF (2026-11-25)

Client page → More → **Download client master** (`ClientMasterDownload.tsx`; the mobile app has the same sheet):
a popup says what is always in the PDF and offers the optional sections (Portfolio, Meetings, Service requests, Tasks,
Emails, Gifts) with their record counts, none ticked to begin with (`GET /api/investors/[id]/client-master/summary`);
**Download PDF** is `GET /api/investors/[id]/client-master/pdf?include=portfolio,tasks…&download=1`. Code `lib/investors/client-master/`:
`types.ts` (pure shapes), `load.ts` (data — the ONLY place that reads the database), `render.ts` (pdf-lib layout, same
fonts / letterhead as the portfolio statement).

- **Page order**: Client Master (KYC & profile, bank, nominees, joint holder, referrals, risk profile — flows over as many
  pages as it needs) → Portfolio (if ticked) → Fixed deposits → Cross-sell holdings → Review details → each ticked section
  (one section each) → **Notes, always last**. A table repeats its heading row across pages.
- **Portfolio is opt-in** (the firm's request, 2026-12-08): unticked, the PDF carries none of the client's investment
  figures — no holdings or SIPs, no AUM / SIP book tiles on page one, no lifetime inflow / outflow.
- **Look**: the shared PDF font (`embedPdfFonts`, DejaVu Sans) — the firm asked for the font NOT to change (a switch to Inter was
  tried and reverted 2026-11-25; do not retry). Sections are `SECTION_GAP` apart; a table has a 22pt heading band and rows
  with their own padding and a rule at each row's bottom edge (never through the next row's text); an empty table is one quiet box,
  not a heading over an empty row; a column is widened to its longest unbreakable word (`need` in `table()`) so numbers and folios are
  never cut mid-way. Rules are stroked lines, not 1pt rectangles (those show seams in some viewers).
- **The viewer's rights still apply**: fields their licence hides (`isFieldAllowed`: PAN, mobile, bank, nominee, risk …)
  are left out as on the client page; an optional section their role cannot see (`available`) is never loaded even if the
  URL asks for it (`want()` in load.ts). Access is `loadViewableInvestor`. Every download is audited
  (`investor.client_master_downloaded`, `piiAccessed`) because the PDF carries personal data.
- Add a section: a field on `ClientMasterData` (types.ts), its query in `load.ts`, its page in `render.ts`;
  `tests/client-master-pdf.test.ts` counts the pages (`BASE`), so update it when the layout gains one.

## List columns — order and added fields (2026-11-16)

Every list's **Manage columns** menu (`components/common/ColumnManager.tsx`) can move a column up / down and
**add a field** from the module's data as an extra column. Done for Clients, Leads, Transactions, SIP Book,
SIP Rejections, Service Requests, Proposals and Meetings. Code: `lib/list-columns/` (`prefs.ts` pure; `server.ts`
reads the cookie; one `<module>-fields.ts` per module).

- **The choice lives in a cookie** (`aina_cols_<module>`: `{order, extra}`), so the SERVER draws the table already
  in that order and loads only the chosen fields for the rows on the page — no flash, no DOM shuffling. Show / hide
  of the built-in columns is still localStorage CSS. An added column's key is `x:<field>`.
- **A field is a catalog row**: static SQL over fixed aliases, returned as display text (India dates, rupees via
  `formatINR`). Only keys in the catalog and offered to this viewer are ever run; a cookie cannot name anything
  else. Personal data (email, mobile, PAN) is withheld by `isFieldAllowed`, and where a viewer can see a record
  outside their book (service requests) the client fields are masked as the page already does.
- **A table draws its columns from `order`** (a header map + a `cellFor(key,row)` switch); the first identifying
  column and the row actions are pinned. To add a field: append to the module's catalog; its test loads EVERY
  catalog field against the real DB, so a wrong column name fails there, not in production.
- **Never export a list's default-column array from a `"use client"` table** — the server page reads it as a
  proxy, not an array, and it fails only at runtime. Keep it in the plain `lib/list-columns` module.
- **Leads, Clients and Families open a pop-up** (2026-12-29, `dialog` on `ColumnManager` →
  `ManageColumnsDialog`): a labelled "Manage columns" button on the list, every column and profile field in one
  searchable ticked list, applied on Save (`columnChoice`, pure). Offer a new profile field there by adding it to
  `investor-fields.ts` / `lead-fields.ts` / `family-fields.ts`, with the licence gate the profile page uses;
  `tests/manage-columns.test.ts` checks its column names without a database. A family's head and member fields are
  cut to the viewer's client book. Up to 40 added fields; the cookie is compact (`v2|order|fields`).
- **Tasks has the same pop-up** (2026-12-31, the list only, not the board). Its added fields are the Tasks export's
  columns plus a few of its own (`task-fields.ts`), so give a new task field to the export and the list gets it. The
  list is rows of flex cells, not a table: each column is a cell carrying `data-col` (`task-columns.ts`).

## Records per page

Every paged list lets the person pick 10 · 20 · 30 · 40 · 50 · 100 rows (2026-12-31): the "N per page" button beside
"Showing 1–50 of …". The choice is per list and per browser (cookie `aina_rows_<list>`, `lib/list-rows/`). A new paged list
reads `rowsPerPage(list, default)` for its LIMIT / OFFSET and passes the same key to `<Pager rows={{ list, fallback }}>`
(`tests/records-per-page.test.ts` fails when the two differ). Not the sheet view (100), boards or charts.

## Overdue tasks — the escalation ladder

Settings → Escalation (`/dashboard/settings/escalation`, 2026-10-24, CEO
review S4). Rules in `lib/tasks/escalation-ladder.ts`, one pass in
`lib/tasks/escalation-run.ts`, run every five minutes by the task reminder
scanner. Stored in `dashboard_settings.settings.escalationLadder` — the
dashboard-thresholds save and reset keep that key.

- **Off until the firm switches it on**, and then only tasks that fall due
  AFTER that moment (`activeSince`) climb — never the backlog.
- A rule per department / task type / priority (most specific wins, else
  "Everything else", 24 / 48 / 72 h) gives the hours overdue at which a task
  reaches: L1 the assignee's reporting manager, L2 the branch head(s) of the
  assignee's branch, L3 the owner(s). A blank hour skips that level.
- Each level is told once (`task.escalated` notification + audit) and
  recorded in `tasks.meta.escalation` (`l1`/`l2`/`l3`: at, to; `to`: everyone;
  `done` once every level is reached). The assignee is never escalated to.
- While it is on, the scanner's instant "team follow-up overdue" ping to the
  branch head is not sent — the ladder does that job at the firm's hours.
- **Escalated to me counts as my own task**: `own()` in `lib/tasks/scope.ts`,
  the task page and its comments let that person open and discuss it; the
  Tasks list has the "Escalated to me" flag (`?flag=escalated_to_me`).

## Task requests are a table (2026-12-07)

New task → **Financial**, **Non-financial** and **Insurance** are the request
table (`components/tasks/RequestTable.tsx`) for every firm: one row per request,
each row's columns following its request (`lineColumns`), several rows and family
members in one task, stored in `meta.request.lines` (type `multi_financial` /
`multi_service` when the rows differ). Two things are web only, in
`lib/tasks/request-table-rules.ts`: **Insurance type** (a policy type) on Quote
preparation, New policy (proposal) and New policy entry, and **Old / New details**
on Bank change and Address / contact change. A new reader of a task's schemes must
read `lines` as well as `rows` (older tasks, and the mobile app's single-request
form). The mobile app is unchanged: there the table and Insurance still need the
`taskRequestTable` / `insuranceTasks` flags.
**Client or Lead first** (2026-12-18): New task opens with "This task is for · Client | Lead", as New meeting does. A lead task is a
General one (the Financial / Non-financial / Insurance chips are disabled: they are requests on a client's account), and the lead
is no longer picked under "Also link to". Switching clears the other side. `related_lead_id` is stored as before.
**The board sorts** (2026-12-18): the sort menu shows on the board too (`?sort=`, same keys as the list); it orders the cards inside
each column. A comment's **Edit** button is always visible to its author (it only showed on hover); only the author can edit it.
**Sub-tasks** (2026-12-18): each has a tick box (done / reopen) and a status menu (Not started · In progress · Completed); the old click-to-cycle pill is gone. Both set `status`, `done` and `doneAt` together (`setStatusOf`).
**Related** (2026-12-21): on the task page the Related card sits right under the title, above the Description.
**SIP Start Date** (2026-12-12, We Care Freedom Wealth): firm switch `sipStartDate` (migration 0344, ARN-249212) gives a
SIP registration row its own date column, stored as `meta.request.lines[].startDate` (YYYY-MM-DD, optional) and shown on
the task page. The same switch gives a Business Entry's SIP line the box (`business_entry_lines.sip_start_date`, migration
0345): a task's date carries to the entry it books, and `registerEntrySips` uses it as the SIP's start (and first debit),
else the business date as before. RTA matching still waits from the business date; Zoho write-back does not read it.
**Edit requests on a saved task** (2026-12-22, every firm; it replaced one firm's `taskRequestEdit` switch, which could only correct the
rows it had): the task page's **Edit requests** (`TaskRequestEditor`) opens the same table, so rows are added, changed, copied and removed
(never the last one — cancel the task). Who: assignee, collaborator (since 2026-12-23), creator or `task.edit.all`, on any status. The rows are one PATCH
(`requestEdit: { lines, mark }`; `mark` refuses a save over somebody else's change, 409); type, total, mode and a title nobody retyped
follow. Older shapes (`rows`, flat fields) are read by `storedLines` (`lib/tasks/request-edit.ts`) and saved back as `lines`. The form's rows ↔
stored rows is one place (`lib/tasks/line-values.ts`), as are the row's API shape (`request-line-input.ts`) and who a row may be for
(`request-lines-server.ts`); New task and this use all three. **Business entries follow** (`rebookBusinessFromLines`): an entry still a draft and
exactly as the task wrote it takes the new rows (cancelled when its last row goes), a new client / product gets a new draft; a confirmed or
hand-edited entry, or a closed task's, is never touched and the person is told. The Timeline does not list row changes; the audit log
keeps the rows before and after. Web only.
**Own non-financial list** (2026-12-12, We Care): firm switch `ownServiceList` (migration 0346) replaces the Non-financial
request list with `OWN_SERVICE_KEYS` (their Zoho "Request For" values) in a searchable dropdown. Its new types are
`own: true` (`nf_*`): offered in no other list, left out of the import sample and SOP links, and written back to Zoho by
their label. `mobile/src/features/tasks/request-types.ts` is a verbatim copy — change both.

**The client's own schemes** (2026-12-16, every firm): a Redemption, Additional purchase or SWP row lists the schemes the row's
member holds, a Switch or STP row lists them under From scheme (To scheme searches the Scheme Master), SIP modification /
SIP stop their running SIPs, SIP rejection follow-up their open rejections and then their running SIPs — each with its
folio, which fills the Folio box (`lib/tasks/held-schemes`, `GET /api/investors/[id]/held-schemes`, `HeldSchemeCell`). A new
request type must be added to `KIND_OF_REQUEST` there, or its row only searches. The
Scheme Master search stays one click away and is what shows when nothing is on record. A held scheme carries its name only:
the registrar's scheme code is not a Scheme Master code. Web only; the mobile form is unchanged.

## Business Entry and Financial requests — We Care's choices (2026-12-29)

Four per-firm switches, on for ARN-249212 by migration 0430 (`lib/business/entry-options.ts`, pure):

- `entryStatusNoneReject`: Status also offers **None** and **Reject** (`none` / `rejected`). Only `confirmed` / `emailed` count, as
  before; a query that drops cancelled entries drops rejected ones too (`isDeadStatus`). A rejected entry is not emailed, books no SIP
  when created, and Zoho write-back leaves it for a person. Moving it (or a None one) to confirmed registers its SIPs. A SIP already in the
  book stays when its entry is later rejected, as with cancel.
- `entryTransactionType`: **Transaction Type** Physical / Online (`business_entries.transaction_type`); write-back sends it to Zoho.
- `sipNoAssetClass`: no Asset class box on a SIP, top-up, stop or pause line; the class still follows the scheme.
- `extraFinancialRequests`: ten more Financial requests (`fn_*`, `own: true`), each booking a Business Entry (SIF as product `sif`,
  Daily SIP / SIP Pause with their `typeLabel`). A new one goes in `FINANCIAL_TASK_TYPES` and `KIND_SQL` too.
  `mobile/src/features/tasks/request-types.ts` is the verbatim copy.

## Business Entry — We Care's shorter form and Associate Name (2026-12-31)

Two per-firm switches, on for ARN-249212 by migration 0467 (which also puts MFU, NSE, CAMS, KFintech, AMC first on its Platform list):

- `entryShortForm`: no Asset class box on any line, no Frequency on a plain SIP (`asksFrequency`: it is monthly), no
  One-time frequency, and Type drops Additional Purchase, SIP Top-Up, Others,
  Switch, STP, SWP and COB (a line already holding one keeps it) and adds **Weekly SIP** (a SIP with weekly frequency, `WEEKLY_SIP_TYPE`; Zoho
  gets "SIP") and **SIF** / **SIF Redemption**. A SIF row typed in a mutual
  fund section is saved on a `sif` entry (`moveSifLines`); editing an entry cannot mix the two. Tasks still book their own types.
- `entryAssociateName`: `business_entries.associate_name`, chosen from the firm's list (Settings → Dropdown options → Associate
  Names, master `business_associate`); in the export, and written back to Zoho where Zoho's list has the name (`maps.ts`).

**We Care's row statuses and Transact Through** (2026-12-31, ARN-249212, migration 0471): `taskRowWorkStatuses` adds Started, In
Process, Link Sent, Link Approved, Link Not Approved and Not Solved to a row's Status. It books like Pending, and
by itself leaves the task's own status alone (joined by `taskRowStatusSync`, below). There Started
stands in for Pending (2027-01-01): Pending is not offered and a row with nothing stored reads Started, in the export too
(`txnStatusShown`). `taskTransactThrough` asks Transact Through (MFU, NSE, AMC, CAMS,
KFintech, Physical) on each Financial row, kept in the row's `platform`, so the booked entry takes it. Web only.

**We Care's shorter Financial list** (2026-12-31): switch `trimmedFinancialList` (ARN-249212, migration 0471) leaves Purchase
(lumpsum), Additional purchase, Redemption, SIP modification, New mandate, Mandate renewal and SIP rejection follow-up out of
New task and Edit requests; a saved task keeps its request. Web only (the app's New task reads no firm list).

**Business Type** (2027-01-01, ARN-249212, switch `entryBusinessType`, migration 0492): Liquid / Equity / Liquid to Equity
on the entry (`business_entries.business_type`). Recorded, shown, exported, and written back to Zoho as each mutual fund
purchase row's Type (over what the scheme's class says). It changes no figure; a line's asset class still follows the scheme.
Tasks do not fill it.

## Task requests — each Financial row's status (2026-12-28, every firm)

A Financial row is **Pending** (nothing stored), **Completed** or **Rejected** (`meta.request.lines[].txnStatus`; older `rows` and
flat tasks keep it where their scheme is). Marked from a dropdown on the task page's rows (`rowStatus` on the task PATCH, guarded by
`rowMark`; same people as Edit requests, any task status) or in the request table. It is not the task's status. **A rejected row is
not booked**: `bookableLines` leaves it out of the task's draft Business entry, and taking the rejection back books it again; a
confirmed or hand-edited entry, or a closed task's, is left alone and the person is told. A new booking path must use
`bookableLines`. Pending rows are booked and confirmed with the task as before. Web only.

## Task requests — Mode of Payment (2026-12-29, every firm)

A Financial row whose request takes the client's money (Purchase, Additional purchase, SIP registration, SIP rejection
follow-up, PMS, AIF) asks **Mode of Payment**: Mandate · UPI · Cheque · RTGS/NEFT · Netbanking (`asksPaymentMode`,
`lib/tasks/request-table-rules.ts`; kept as `meta.request.lines[].paymentMode`). Optional. Shown on the task page, exported,
and noted on the Business Entry line the task books. It is not the Mode / Transaction Mode column. A new request type that
takes money must be added there. Web only.

## Task requests — Transaction Mode (one firm only)

2026-12-25, Investment Options. Firm switch `taskTransactionMode` (group Tasks; on by migration 0412): the Mode column of a
**Financial** row (New task and Edit requests, web and the mobile table) is **Transaction Mode** — NSE / CAMS / Physical — in place of
Online / Offline; insurance and KYC rows are unchanged. It is kept on the row (`meta.request.lines[].mode`), optional, shown on the
task, exported under Mode, and noted on the Business Entry the task books. It is NOT `meta.boChannel` (still online / offline only),
so the Operations Dashboard's Mode filter counts these tasks as Not recorded. A row saved earlier keeps its Online / Offline.
Rules: `modeOptions` / `modeLabel` (`lib/tasks/request-lines.ts`, copied to the app).

## Task requests — no Mode on Financial rows (one firm only)

2026-12-28, Shah Financial Services. Firm switch `taskNoFinancialMode` (group Tasks; on for ARN-173086 by migration 0427): a
**Financial** row (New task and Edit requests, web and mobile) asks no Mode. `asksMode` (`lib/tasks/request-lines.ts`, copied to the
app) is the one rule — a new screen that draws the box must use it. Insurance and KYC rows are unchanged, a mode already saved stays
on its row, and a firm with `redemptionOnlineOffline` still asks a redemption its route.

## Tasks — SIF and SIF Redemption requests (one firm only)

2026-12-31, Shah Financial Services. Firm switch `taskSifRequests` (group Tasks; on for ARN-173086 by migration 0483): the
Financial request list (New task and Edit requests) also offers **SIF** and **SIF Redemption**, the two of
`extraFinancialRequests` alone. The strategy is typed (or searched, below); each books a SIF Business Entry. `withSifRequests`
(`lib/tasks/request-types.ts`) adds them — a new screen that lists requests calls it. Web only.

## Redemption task — Online / Offline (one firm only)

2026-11-02, Nimesh C Shah. Tenant feature flag `redemptionOnlineOffline`
(`config/feature-flags.ts`, off for everyone; a super admin switches it on for
ONE firm under Super admin → Tenant → Access → Tasks). With it on, a
**Redemption** row of the New task request table must say **Online / Offline**
in its Mode column; the choice is the task's `boChannel` and fills the
sub-tasks from `REDEMPTION_ROUTE_CHECKLISTS` (`lib/tasks/request-types.ts`):
offline = slip to client · received · sign · send to AMC · RTA data check ·
payment check; online = entry on platform · client confirms · RTA data check ·
payment to client. Every other firm, and every other request, keeps the
ordinary list. Never hard-code a tenant id for this.

## Tasks — when one is overdue, and when reminders fire (2026-11-27)

One rule, in India time: `lib/tasks/due.ts` (pure) and its SQL twins `lib/tasks/due-sql.ts`; the mobile app's copy is
`mobile/src/lib/due.ts`.

- **Overdue only once the due DATE has ended in India** — `due_at < ${TASK_TODAY_START}` (SQL) / `isPastDue()`. A task is
  "due today" all day, whatever time `due_at` holds (a date with no time is stored at midnight UTC, which is why it used to
  turn overdue at 5:30 am). Never write `due_at < now()` for a task again.
- **Reminders from a date with no time count from 10:00 am** (`WORKING_HOUR`, `reminderInstant()`): on the due date 10:00,
  1 day before 10:00 the day before, 1 h / 3 h before 9:00 / 7:00. A due with its own time counts from that time. Migration
  0295 moved the reminders still waiting.
- **"Custom date & time…"** (2026-12-26) is a moment someone picks, on the New task form and the task page: India time, needs
  no due date, and is refused when blank or already gone (`customReminder()`).
- **Alerts about lateness wait for the working day**: the overdue alert goes from 10:00 the morning after
  (`TASK_OVERDUE_ALERT_BEFORE`), and the escalation ladder runs only from 10:00 (`workingDayStarted()`), counting its hours
  from the end of the due date (`dueEndSql`).
- **Never print a time for a date-only due** (2026-12-04): it is stored at midnight UTC, which reads as 5:30 am. Use
  `lib/tasks/due-label.ts` — dashboards (Top actions, Upcoming 7 days) and alerts show the task's reminder instead,
  or the date alone.

## SLA is removed — do not restore it (2026-12-29)

The firm's rule, for every firm: no SLA anywhere in the CRM, the website, the
training lessons or the mobile app. No SLA date, badge, clock, filter, sort,
column, card, percentage or setting, and never the word in anything a person
reads. What replaced it:

- **A task has one deadline, its Due date.** `tasks.sla_due_at` is no longer
  read or written (column kept; its history lines are hidden). In the filter
  and rule catalogs the old field key is `retired`: it still resolves, to the
  due date, for saved filters and rules, and is never offered. A new list of
  catalog fields must skip `retired`.
- **A service request shows how many days it has been open.** Only a COMPLAINT
  has a date to meet, 21 days (SEBI), shown as **"Resolve by"**; overdue =
  `srOverdueSql` (`lib/metrics/service.ts`): a complaint, still open, past
  that date. `sla_response_at` / `sla_resolution_at` are still written on
  every ticket because the nightly escalation reads them — never show them on
  anything but a complaint.
- **SIP bounces, claims, policies, leads and opportunities** show days waiting
  ("Pending over 2 days", "Open 90+ days"). A blueprint stage's
  `sla_days` is **"Remind after (days)"**: it drives the stuck-lead alert and
  is not shown as a limit.
- **The alerts stayed**, in plain words. So did TAT (time taken).
- Internal names (`slaDays`, `claimSlaDays`, `sip.rejection.sla_breached`,
  the `breached=1` link) are saved in settings, links and events, so they
  keep their spelling; people only ever see the label. Old links and saved
  views (`due=sla_risk`, `sort=sla`, `tab=sla`) still open.
- Migration 0431 changed the word in saved text (automations firms had
  installed, a dashboard description, a help guide).

## Date AND time on tasks and service requests (2026-12-18)

Entry and Due on a task, and **Request received** on a service request, are date-time fields (`DateTimeField`, India time,
15-minute steps). Helpers: `lib/dates/ist-input.ts` (`toIstInput` / `fromIstInput` / `dueToInput` / `formatIstDateTime`).

- **`tasks.entry_at`** (migration 0376, timestamptz) is the entry moment; `entry_date` stays as its India DAY (a trigger keeps the
  two in step, so the daily report, client master and imports that read the day are untouched). The history trigger tracks
  `entry_at`. A task made before 0376 reads its entry as 10:00 that day, or its creation time when entered the day it was created.
- **`service_requests.received_at`** (0376) defaults to now and was filled from `created_at`. Reads use
  `COALESCE(received_at, created_at)`. The ticket's internal clocks still run from creation — not moved to the received time.
- **A due date with no time** (legacy, midnight UTC) shows as 10:00 and is rewritten only when the person changes it: forms send
  `dueAt` / `entryAt` only when edited. **Overdue is still decided by the DATE** (`lib/tasks/due.ts`): a due time
  does not make a task overdue earlier in the day.
- **Filters**: `timeRangeCond(sp, key, column)` (`lib/filters/date-range.ts`) takes `yyyy-mm-dd` or `yyyy-mm-ddTHH:mm` per end,
  India time; `CompactFilter` `date_range` has `withTime`. Used for Tasks (entry / due), Service Requests (received), and
  their exports. The Advanced filter's date-time fields use `DateTimeField` and the compiler binds a typed minute as `+05:30`.

## Task times from now, typed times, no Follow-up Meeting (We Care, 2026-12-31)

Two firm switches, on for ARN-249212 by migration 0448. `taskTimesFromNow` (`lib/tasks/task-times.ts`): New task opens with Entry
at the current minute and Due 15 minutes later, the same day; both follow the clock until the person sets them (a person changing the Entry TIME never moves Due; a new Entry date takes an
unset Due to that date), and the Entry /
Due time boxes (New task and the task page) can be typed into as well as picked from (`DateTimeField typeableTime`,
`parseTypedTime`). The app's New task sets the same due (`features/tasks/task-times.ts`). `noFollowUpMeeting`
(`lib/review-meetings/type-choices.ts`): New meeting offers New Meeting and Review Meeting only; a screen that asks for a
follow-up (a lead's journey) starts on New Meeting; saved follow-ups, the list filters and the import keep the type.

**"Assign To" and the title's place** (We Care, 2026-12-31): firm switch `taskAssignToLayout` (`lib/tasks/form-layout.ts`; on for
ARN-249212 by migration 0454). New task and the task page say **Assign To** (not Assignee), as does the app's filter, and New task
(web and app) asks What needs doing after the type of task and its request table.

## Clone — a task or a meeting again (2026-12-31, every firm)

The two lists' actions offer **Clone**. A **task** is copied at once and opened on its page: `POST /api/tasks/[id]/clone` builds
the body (`lib/tasks/clone.ts`) and runs the create route, so a financial copy books its own draft Business Entry. It starts Open,
with no sub-task done, no row Completed / Rejected, no repeat, comments, files or history. A **meeting** is not saved: Clone opens
New meeting filled from it (`lib/review-meetings/clone.ts`, `?clone=<id>`), because the meeting page cannot change who it is with,
its type or length, and a saved copy would book the RM and could message the client with the old date. A new task or meeting field
that a copy should keep must be added to those two files.

## Tasks — entry date and closed date

2026-10-30. `tasks.entry_date` (migration 0254) is the day the task was ENTERED:
today (India) unless the New task form's **Entry date** says another day; editable
on the task page. `tasks.completed_at` is the **closed date**, written by the
database (`task_entry_and_closed_dates` trigger): set when the status BECOMES
completed, kept when a completed task is re-saved, cleared when it is reopened —
so the opportunity journey, bulk actions and workflows all get it. The task page
shows Entry Date, and Closed Date once completed. Do not set `completed_at` from
application code.

## Tasks — collaborators (2026-11-27)

New task and the task page have **Collaborators** beside "Assigned to": teammates who work on the task with the assignee
(`tasks.collaborator_ids`, migration 0301; at most 10; the assignee is never also listed). Rules in
`lib/tasks/collaborators.ts` (pure), `collaborators-sql.ts` and `collaborators-server.ts`.

- **"My task" includes a collaborator**: `worksOnSql()` / `worksOnTask()`. Never test `assignee_id` alone to decide who
  may see or work on a task. That covers the Tasks module (and "Assigned to me"), the task's child routes, the sidebar
  badge, calendar, search, export and the mobile app's scope; reminders, overdue alerts, comments and status changes
  reach them.
- **Not theirs to decide**: deleting the task and changing who is on it stay with the assignee, the creator and
  `task.edit.all`.
- **Counted once**: dashboards, reports, scorecards, escalation, QA sampling and the list's Assignee filter still follow
  the assignee alone — except, at a firm with `collaboratorTasksOnDashboard` (Shah Financial, ARN-173086, migration 0416),
  the viewer's OWN Relationship Manager Dashboard, which counts tasks shared with them too (`taskStaffMatch` / `myTasksHref`,
  `lib/dashboard/my/window.ts`; a new task figure on that desk uses them, never `staffMatch("assignee_id", …)`). The mobile app has no collaborator picker yet.

---

## Tasks — buttons by team member (2026-12-03, one firm only)

Akshar Invest. The Tasks LIST shows the **Owner / Admin** a "By team member" card: a button per active team member
with their number of tasks on the tab being shown; a click lists that person's tasks, a second click everyone again.
Firm switch `taskTeamStrip` (group Tasks; on for ARN-110756 by migration 0310) AND the `owner` role — both, in
`lib/tasks/team-strip.ts`. Never a tenant id.

- A count is taken over the list's own conditions (tab, search, filters, "Assigned to me / by me") with the Assignee
  filter set aside, so a button's number is what its click lists. A new list condition goes into `conds` / `listConds`
  BEFORE `beforeAssignee` is copied in `tasks/page.tsx`.
- A click is the ordinary Assignee filter (`?assignee=`): the assignee alone, not collaborators. Unassigned tasks have
  no button. Someone no longer active appears, marked "(inactive)", only while they hold tasks on the tab.
- Not on the board layout (it has no tabs).

---

## Tasks — open sub-tasks become tasks (2026-12-25, one firm only)

Shah Financial Services. Firm switch `subTasksBecomeTasks` (group Tasks; on for ARN-173086 by migration 0414): when a task is
completed, each sub-task (`meta.checklist`) still open and assigned to someone becomes that person's own task, with the same
client, priority and department; due on its action date, else the main task's due date, never a past one
(`lib/tasks/carry-sub-tasks.ts`). The sub-task keeps `movedToTaskId` ("Opened as its own task"). The new task's id comes from
(task, sub-task), so reopening or re-saving never makes a second one. **A new way of completing a task must call
`openSubTasksAsTasks`** after its update, in the same transaction (today: task PATCH, bulk, opportunity close and step hand-offs,
proposal accepted / revised, QA verdict, privacy request and breach, workflow update field). It is the person's own work carried
on, so it does not ask Automatic tasks. Also when a sub-task is changed on a task already completed; tasks completed earlier are
otherwise untouched. Imports are records and carry nothing. Never a tenant id.

## Tasks — Client / Lead column first (2026-12-18, one firm only)

Shah Financial Services. Firm switch `taskClientColumnFirst` (group Tasks; on for ARN-173086 by migration 0386): on the Tasks LIST the
Client / Lead column comes first and Task second (PAN, where a firm has it, stays right after Client / Lead; the column is a little wider,
`clientColumnWidth`). Only the order changes — the board, the stored title, search and export are untouched. The list reads the switch with
`useFirmFlag`, fed by the dashboard layout's `FirmFlagsProvider` (`lib/tasks/client-column-first.ts`). Never a tenant id. (A first attempt that
put the client's name inside the title, `taskClientFirstTitle`, was reverted the same day; migration 0383 cleared its override.)

## Tasks — Blocked after Completed on the board (2026-12-18, one firm only)

Akshar Invest. Firm switch `taskBoardBlockedLast` (group Tasks; on for ARN-110756 by migration 0377): the Tasks BOARD's columns read
Open · In Progress · Completed · Blocked · Cancelled. Only the order changes (`orderBoardColumns`, `lib/tasks/board-order.ts`; the board reads
the switch with `useFirmFlag`, fed by the dashboard layout's `FirmFlagsProvider`). Every other firm keeps Blocked before Completed. Never a tenant id.

---

## Tasks — the client's PAN (2026-12-09, one firm only)

Akshar Invest. Firm switch `taskClientPan` (group Tasks; on for ARN-110756 by migration 0331): the Tasks board shows the
client's PAN under their name on a card, and the list adds a **PAN** column after Client / Lead. The WHOLE PAN, the firm's
choice (every other client list masks it). `lib/tasks/client-pan.ts`: the PAN reaches the browser only when the switch is on,
the licence does not hide PAN (`isFieldAllowed(…, "investor", "pan")`) and the task's client is in the viewer's scope (it is
blanked with the client's name, `taskClientVisibleSql`); `ownPan` means a minor's or PAN-less client's stored key shows
nothing. A lead has no PAN. Not on the task page or the export.

---

## Tasks — the Timeline (2026-11-24)

The task screen's **View Timeline** button (`TaskTimeline.tsx`) opens a popup: when
the task was created and by whom, then every edit as its own line — field, from → to —
grouped by day, with a filter by field. What one person changed in one minute is a single
entry carrying the time and their name; someone else's is its own entry
(`lib/timeline/group.ts`, shared by the task, opportunity and client popups).

- **The history is written by the database, not by routes.** Migration 0284: the
  `tasks_record_history` trigger writes one `task_history` row per creation and per edit,
  holding every TRACKED column that changed with its old and new value (the list is in
  the trigger; `meta` counts only its action-point `checklist`). A task is changed from
  many places (form, bulk, opportunity journey, workflows, the escalation ladder) and any
  app-side log would miss some. A history failure is a WARNING, never a failed save.
  Never write `task_history` from application code.
- **Who** is the transaction's `app.user_id`: `withIdempotentMutation` / `withTenant(…, {userId})`
  set it, and a task route that opens a plain `withTenant` calls `actAs(tx, session.userId)`
  (`lib/tasks/history.ts`) first. No user (a workflow, a scanner) reads as "System". A new
  task route that changes tasks must do the same, or its edits are credited to System.
- **Wording** is `lib/tasks/history-format.ts` (pure, tested): labels, enum words, India-time
  dates, names for ids, one sentence per action point that changed. To track another column,
  add it to the trigger's list in a NEW migration (never edit 0284) and to `FIELD_LABELS` /
  the field sets there.
- **Comments are on the Timeline too** (migration 0286): a trigger on `task_comments` writes
  `comment_added` / `comment_edited` / `comment_deleted` rows (the text in `changes.comment`),
  credited to the author, or to `app.user_id` for an edit or delete — the comment routes call
  `actAs`. The "Need information" question and answer are comments, so they appear. A comment
  deleted before 0286 is not added (nobody can say who removed it). Due dates are shown
  as the day they were picked (`formatDue`), not as "5:30 am".
- **Attachments too** (migration 0287): a trigger on `task_attachments` writes `attachment_added` /
  `attachment_removed` rows (`changes.attachment` = { from, to }, one side `{ name, size, type }`),
  credited to the uploader, or to `app.user_id` for a removal (the attachment routes call `actAs`).
  A file removed before 0287 is not added.
- **Editing a comment** (2026-11-27, `PATCH /api/tasks/[id]/comments/[commentId]`): its AUTHOR only (no owner override),
  on a task they can still open (`ownsTaskThread` / `taskInScope`). The thread shows "edited" when `updated_at` is later than
  `created_at`; only newly @mentioned teammates are notified. Web only: the mobile app has no edit yet.
- `GET /api/tasks/[id]/history` follows the same access as opening the task. Tasks that
  predate 0284 show their creation from the task row and a note that earlier edits are not
  itemised. `/api/audit?entityType=task` does NOT check task access — do not build on it.

**Removing a description** (2026-12-31, one firm only): switch `taskClearDescription` (ARN-249212, migration 0472). The task editor
sends an emptied Description as removed (stored NULL) and the Timeline shows "Description was removed" with the old text. Other
firms' empty box is not sent, so their old text stays.

## Tasks — the daily report, PDF and morning email (2026-12-17, Investment Options)

Tasks → **Daily report** (before QA queue): pick a day, download a PDF — that day's tasks team member by team member (task,
assigned date, due date, assigned by, assigned to, status), a per-member summary page, and a last page of everything still
pending. Code `lib/tasks/daily-report/` (`core.ts` pure rules and figures), `GET /api/tasks/daily-report`.

- **A day's tasks** are those assigned, due, completed or worked on by a person (`task_history`) that day; cancelled and
  deleted ones are left out. Status is as it stood that day; the pending page is as on the moment it is made.
- **Only that firm**: switch `dailyTaskReport` (migration 0374). **Download**: Owner / Admin only, and the permission
  `task.report.download` in their permission list can be unticked (hidden from other firms' permission editor).
- **Morning email**: the `daily-task-report` worker, 8 am India time (retries until noon, once per day), to
  `dashboard_settings.settings.dailyTaskReport.to` — set by 0374, never a constant in code, so another firm given the
  switch sends nothing until an address is set for it. `to` may hold several addresses separated by commas,
  all on one mail (0407 added a second for Investment Options). **A one-time send**: set
  `dailyTaskReport.sendOnce = { to, date }` (by migration); the worker mails that day to that address alone, at any
  hour, and removes the request (0408).

---

## Attendance — the daily report PDF (one firm only)

2026-12-25, Investment Options. Attendance → **Daily report**: pick a day, download a PDF with every team member's entry and exit
time, status, time worked, all clock-ins / outs when there was more than one pair, and late / early remarks
(`lib/attendance/daily-report/`, `GET /api/attendance/daily-report`). Firm switch `dailyAttendanceReport` (group Office; migration
0415). **Download**: Owner / Admin only, and `attendance.report.download` can be unticked (hidden from other firms' editor).
An owner who is not tracked (Attendance settings) is listed only for a day they clocked in. **Email**: no mail of its own; a firm
with the daily task report switch too gets it attached to that 8 am mail (and a one-time send), to the same addresses
(`dailyTaskReport.to`; `lib/tasks/daily-report/mail.ts`).

---

## Personal targets — Settings → Targets & quota (2026-11-24)

Each team member's FY targets are set in **Settings → Targets & quota** and are exactly the seven cards of the
dashboard's **My target tracker**: SIP book, Net new SIP, Net business, New clients, Meetings, Review meetings,
Insurance business (`lib/targets/personal-targets.ts`). One ANNUAL figure each, stored in `kra_targets` — the table
the tracker, the RM desk and the branch view's per-person figures read (`loadBookTargets`, `PERSON_KEY` in
`my/window.ts`) — which the tracker phases into a week or month. A blank (or 0) deletes the row: "Not set", never a
target of zero. `PUT /api/targets { userId, fyTargets }` writes it (managers any member, others only themselves);
`tests/personal-targets.test.ts` fails if a field's key or label stops matching the tracker. The Team scorecard's
targets page still edits the same table (it also offers metrics the tracker does not use), but the tracker's
"Set targets" links point to Settings. The old users-row fields (`annual_target`, `sip_monthly_target`, …) are
still accepted by the API for the mobile app but are no longer asked for, and nothing copies them across.

## Excel import — Tasks, Meetings, Service requests (2026-11-24)

An **Import** button on each of the three lists (owner / `task.edit.all`, `review_meeting.manage.all`,
`service_request.manage`) opens `/dashboard/<module>/import`: download the **sample sheet**, fill its Data
sheet, upload. Code `src/lib/imports/sheet/` (one flow for all three), screen
`components/imports/SheetImport.tsx`, routes `/api/{tasks,review-meetings,service-requests}/import[?mode=check|import]`
and `…/import/sample`.

- **A module is a SPEC (pure data) plus a few functions.** `specs/<module>.ts` lists the columns — heading,
  required, kind, what to enter, allowed values, aliases — and example rows. The sample workbook, its
  Instructions sheet, the page's column list and the header matching all come from it, so they cannot drift;
  `tests/sheet-import.test.ts` fails when an example uses a column that does not exist or a value the importer
  would refuse. `<module>.ts` is `ImportModule`: `prepare` (look everything up ONCE), `parse` (one row; report
  problems on `row.fail`), `commit` (a savepoint per row, so one refused row never undoes the rest).
- **Check first, then import.** The page sends the same file twice: `?mode=check` reads and checks EVERY row
  (nothing saved: how many are ready, and each problem with its sheet row and column), `?mode=import` saves the
  rows that passed and lists the rest. Nothing is held between the two. Max 2,000 rows, 5 MB.
- **An import is a RECORD, not a new event.** Nothing a client would see or an automation would react to is
  produced: no `events_outbox` row, no client acknowledgement (service requests), no confirmation / reminder
  workflow and no journey advance (meetings), no per-task alert (tasks: ONE notification per assignee with a
  count). Kept from the normal create paths: the service-request ticket series and internal clocks (from the Created
  Date), the meeting double-booking guard for meetings still to happen (against the firm's live meetings AND the
  file's earlier rows) and the RM's reminder task for a meeting more than a day away.
  `app.user_id` is the importer, so a task's Timeline credits them.
- **Who a row means is looked up, never guessed.** `lookups.ts`: team members by email or exact full name,
  clients by PAN (a PAN that matches nobody is an error, never a fall-back to the name) or exact unique name,
  leads by mobile (last 10 digits) or exact unique name. Clients and leads are found only among those the
  importer may see (`investorScopeSql` / `leadScopeSql`). An ambiguous name is a problem on the row.
- **Cells are read as text** (`cell.ts`, pure): a number in a date FORMAT becomes ISO text with no time-zone
  arithmetic; numeric dates are DAY FIRST (24/11/2026); a due date with no time is stored at midnight UTC as the
  task screen does, anything with a time is India time. The importer reads the sheet called "Data", else the first.
  A **.csv** is read by our own reader (`csv.ts`: UTF-8 with or without BOM, else Windows-1252; `,` `;` or tab; quoted
  fields; Excel's `="9876543210"`), never by the spreadsheet library, which would turn 05/06/2026 into a US date —
  dates stay as typed and are read day first. The kind of file is decided by its first bytes (`isWorkbook`), not its name.
- **A new module** needs: a spec, a module, two route files that name their own capability inline (`check:rbac`
  looks for it), a page, and an Import button. Complaint-only fields on a non-complaint row are refused, not
  silently dropped. A Closed Date on an imported Completed task is written on insert (the closed-date trigger
  keeps a value it is given) — the one place application code sets `completed_at`.
- **The sample workbook is written by our own small writer** (`xlsx-writer.ts`, node:zlib + a hand-written zip),
  not SheetJS Community, which cannot write the heading colours, the frozen heading row or the dropdowns that make
  the sheet easy to fill. SheetJS is only used to READ uploads. It has **Data** and **Example** (shown) and a
  **Lists** sheet that is HIDDEN — the dropdowns read it, since Excel's inline lists stop at 255 characters and
  there are 38 task types. There is no Instructions sheet (removed at the firm's request): what each column takes
  is on the import page (`allowedText`, the spec's notes). `tests/sheet-import-writer.test.ts` reads the workbook
  back (central directory, CRC of every part, headings, dropdown ranges); open a regenerated sample in Excel
  after any change to the writer.

## Claims — the claim process (2026-12-31, flag `insuranceClaimProcess`)

On for We Care only (migration 0449; the firm's rule of 2026-12-31: no other
firm). It adds to the claims register, never replaces it. Code:
`src/lib/insurance/claim-process/` (`core.ts` pure and tested, `service.ts`,
`scan.ts`), UI `src/components/insurance/claims/`, page
`/dashboard/insurance-claims/guide`.

- **One row per claim** in `insurance_claim_process`: the route (cashless ·
  reimbursement · pre / post hospitalisation), the steps done, the insurer's
  queries, the papers and the bills. A claim that is not a health claim has no
  route, only the details its kind of policy needs (`fields.ts`), which live in
  `insurance_claims.details`.
- **A step writes the claim's own dates and status**, so the register, the
  Claims Dashboard and the reports keep reading `insurance_claims`. Never read
  a status from the process.
- **Whose turn it is** (`clockOf`) comes from the steps and an open query. Say
  "Reply due", never SLA.
- **"File checked"** is for the owner and the people chosen in the claim guide.
- **Mails go only when a person presses Send.** To a client through
  `composeAndSendEmail` (consent and compliance), to an insurer from the
  sender's own mailbox.

## Reviews — heads only, and no self-booking (2026-12-31, per firm)

- `dashboard_settings.reviewClients` = `heads` (We Care, migration 0453) counts
  a review as due only for a family head, a client with no family, or a family
  whose head is not live. Every review-due count and list goes through
  `lib/investors/review-clients.ts`; a new one must too.
- `tenants.feature_flags.autoNextReview` = false (We Care) stops a completed
  review from booking the next one. Settings, Task templates holds the switch.

## Daily habits — the cues that bring people back (2026-10-08)

Built from an Atomic Habits review of adoption: make the cue obvious, the
action easy, the result satisfying.

- **Morning cue.** The 8 am briefing (`workers/daily-briefing.ts`) is in
  `MOBILE_ALERTS`, so it reaches the phone.
- **Removed at the firm's request (2026-10-29) — do not restore:** the Daily
  Job Tracker and Next Best Action pages and sidebar items, the 6:30 pm "close
  your day" nudge, the first clock-in opening the tracker, the tracker
  reminder, the Team tracker, the weekly team pack and Settings → Daily
  tracker, and the client page's Recommended actions card (same engine,
  removed the same day). Their addresses redirect (`/dashboard/next-best-action`
  → Dashboard, `/dashboard/tasks/daily`, `/daily/team`, `/weekly-pack` →
  Tasks). Kept because other things use them: `lib/nba/engine.ts` (the AI
  client brief), `lib/daily-tracker.ts`
  + `/api/daily-tracker` + the `daily_trackers` table (the mobile app's
  Daily screen, until a mobile release drops it).
- **A call is logged in one tap.** Any Call / WhatsApp / SMS / Email launcher
  carrying `contactLogAttrs(subject)` (`lib/activities/contact-log.ts`; or
  `ContactQuickActions logFor=…`, or `announceContact` after a `window.open`)
  makes `ActivityLauncher` (mounted once in the layout) ask "How did it go?".
  One tap posts to `/api/activities`; "No answer" / "Busy" never move
  `last_contact_at`. A NEW contact launcher for a client or lead should carry
  the attributes. "Log a call" in Ctrl/Cmd+K, "+ Add" and the mobile "+" opens
  the drawer with a client / lead picker (`openLogActivity`).

## The practice as a system (2026-10-08)

Built from *The E-Myth Revisited*: help the owner work ON the firm, not just
in it. Sidebar group **Practice**: Practice Systems (owner, branch head,
compliance) and the Operations Manual (the SOP library, open to everyone).
Migration 0245; schema `db/schema/practice.ts`; code `src/lib/practice/`;
pages `/dashboard/practice/*` with `PracticeNav`; access `lib/practice/access.ts`
(`canViewPractice` to see, `canManagePractice` — owner / settings.users — to change).

- **The vocabulary is code** (`catalog.ts`): 12 core processes (each with its
  default owner position, recipes, Automations-rule modules, task / request
  types and one measure), 7 default positions with contracts, the default
  service promise per tier. Per-firm settings live in the tables.
- **Systems map** (`map.ts`, `/dashboard/practice`): each process scored on
  documented (an SOP linked to it, its task / request types or its journey
  stages), owned (a position WITH a holder), measured (`measures.ts` has data)
  and automated (an enabled recipe workflow, or an enabled `workflow_rules`
  rule on one of its modules). "Turn on" publishes a draft recipe workflow via
  `/api/workflows/[id]/publish` — flipping `enabled` alone never fires it.
- **Positions** (`positions.ts`): jobs, not people; seeding suggests holders
  by role and gives each process its default owner. Owner dependency is
  `lib/metrics/owner-dependency.ts` and an Owner Dashboard card.
- **SOPs in the work** (`sop-links.ts`, `/api/sop-links`): an SOP links to a
  process, task type, task template (tasks record `meta.templateId`),
  position, journey stage (`"<subjectType>:<stageKey>"`, e.g. `lead:call_done`)
  or request type. The task drawer's "How we do this" shows only the MOST
  specific SOPs (the task's own links, else its process's — never the
  assignee's position, which belongs in `/dashboard/practice/manual`). The
  lead page shows the script for its stage. SOP markdown renders as React
  elements (`sop-markdown.ts`), never HTML.
- **Starter manual** (`starter-manual.ts`): 30 MFD SOPs + 8 lead-stage call
  scripts, keys `mfd_*`, installed idempotently from the Operations Manual;
  a deleted one is never resurrected. Distributor wording: never "advise".
- **Service promise** (`promise.ts`), **strategic objective** (`strategy.ts`,
  money on a compound path, counts on a straight one; baseline captured on
  first save) and **message tests** (`experiments.ts`: templates grouped by key
  minus a variant suffix `_v2`/`_b`/`_alt`…, two-proportion test at ≥ 30 sends).
  Anything the CRM does not record reads "Not recorded", never 0%.
- **Route gotcha:** import the RBAC check as `import { require as requireCap }`.
  A bare `require(…)` in a route makes Next's bundler treat it as CommonJS and
  every request 500s; `check:rbac` accepts `requireCap(`.

## QA sampling — a check of completed work

Settings → QA sampling and Tasks → QA queue (`/dashboard/tasks/qa`,
2026-10-26, CEO review S7). Code `lib/qa/sampling.ts` (settings, the weekly
pass, the verdict) and `lib/qa/results.ts` (queue, pass rate).

- **Off until the firm switches it on.** Then every week (the task reminder
  scanner, any pass from Monday) a share of each person's tasks completed the
  week BEFORE (Mon–Mon IST; firm-set %, rounded up; chosen types or all) is
  picked — deterministic per week (md5 order), never twice for a person-week.
- **A check is a task** (`qa_review`, meta `qaOf` / `qaDoerId` / `qaWeek`) for
  the person's reporting manager, else their branch head, else an owner —
  never the doer. It escalates under the ladder like any task.
- **The verdict** (`POST /api/qa/reviews/[id]`, the checker or an owner):
  closes the check (meta.qa), stamps the task checked (meta.qaResult); a Fail
  needs a reason and gives the doer a `qa_correction` task. Audited
  `task.qa_reviewed`. Pass rate = passes ÷ checks with a verdict.
- Stored in `dashboard_settings.settings.qaSampling`; the thresholds save and
  reset keep it (`KEPT_KEYS` in that route — add any new key stored there).
- Not built yet: enrolling someone in an SOP's induction lesson after N fails
  on that SOP — it needs the SOP link on tasks (S1).

## Bottlenecks — where work waits

Reports → "Bottlenecks — Where Work Waits" (`/dashboard/reports/bottlenecks`,
2026-10-26, CEO review S10). Loaders `lib/reports/bottlenecks.ts`, maths
`bottlenecks-core.ts` (pure, tested).

- Two journeys keep stage history: Lead → client (`lead_stage_history`, the
  sales SOP and the onboarding) and Opportunities (`blueprint_stage_history`).
  A new journey with history needs its own branch in `loadStays`.
- Per stage: stays that FINISHED in the period give the typical (median) and
  slowest-10% wait; open stays of running cases give "in it now". A stage
  with no transition onward is never "waiting". A won lead whose onboarding
  never started IS waiting (Won Lead has onward steps).
- Person = the case's owner, branch = the lead's / client's branch; what the
  viewer sees is `resolveDataAccess` (firm / branch / team / own), as on the
  dashboards. Tasks: creation → done by type, by assignee.

## Automatic tasks — off unless the firm switches them on

Since 2026-12-18 (the firm's decision) the CRM creates NO task by itself for
any firm unless its owner ticks **Automatic tasks** (Settings → Task
templates; `tenants.feature_flags.autoTasks`, `lib/tasks/auto.ts`). Every
side-effect task — a lead's first follow-up, callback and meeting-eve
reminders, the next onboarding stage, SIP-rejection follow-ups, opportunity
and proposal follow-ups, money-expected / FD reminders, monthly compliance,
DSC, QA samples, privacy deadlines, the offboarding hand-over — asks
`autoTasksOn(tx, tenantId)` first and simply skips the task; the rest of the
action still happens. **A new automatic task must ask too.** Tasks a person
makes are never gated: the task form, meeting action items, repeat tasks,
imports, macros, and buttons or pop-ups where the person picks who / when.
Code that stores a created task's id (`reminderTaskId`, privacy
`taskId`) must cope with none.

## Sheet view — editing many leads or clients at once

A third view on Leads and Clients (`?view=sheet`, 2026-12-24): type, paste from
Excel, fill down, then one Save with a review. Code: `src/lib/sheet/`,
`src/components/sheet/`.

- **There is no bulk write.** Each changed row goes through the SAME route as
  the form (`PATCH /api/leads/[id]`, `/api/investors/[id]`) and a stage through
  `blueprint/advance`, so every access rule, audit row, task and message is the
  usual one. Never add a sheet-only save endpoint.
- **Nothing is overwritten silently.** The sheet sends `expected` (what the cell
  showed) and `expectedStage`; the route answers 409 `conflict` when the record
  says otherwise, and the person picks "Use theirs" or "Keep mine". Callers that
  send no `expected` are unaffected.
- **Who**: capability `data.sheet` (owner, branch head by default; tick it for
  others) AND the edit right of that list. A branch head has no client edit by
  default, so they get the Leads sheet only.
- **Locked cells say why**: PAN (masked), figures the CRM works out, a family
  member's city and review frequency (the head's / family's), a minor's risk
  category. Meeting Scheduled and Won cannot be chosen: each needs its own step.
- **Client rows save one at a time when an RM changes** — a family moves
  together, and the next row must see it.
- Unsaved edits survive paging, search and filters; leaving asks first (the
  sidebar's rows are `role="link"` with `data-href`, not anchors).
- **It opens on the full page** (the firm's request, 2026-12-25): `SheetPage`
  (`components/sheet/SheetPage.tsx`) wraps the filters, sheet and pager on both
  list pages and covers the menu, top bar and header. "Exit full page" lasts
  until the sheet is left; a phone is never covered.

## Tasks — status from the list, and Sheet view (one firm only)

We Care, 2026-12-31. Firm switches `taskListStatus` and `taskSheetView` (on for ARN-249212 by migration 0479).

- Both offer what the task page's Status box offers, from one place: `statusBoxOf` / `statusBody`
  (`lib/tasks/status-choices.ts`). A status added to the task page belongs there too.
- The sheet is `?layout=sheet` (`view` is whose tasks), 100 rows, needs `data.sheet` and a task edit right. No
  bulk write: each row is the task's own PATCH, with `expected` compared under the row lock (409 `conflict`).
- Columns, cells and the body are `lib/sheet/tasks.ts`. A date-only due shows no time and stays date-only.

## Tasks — opening on "Assigned to me" (two firms)

Firm switch `tasksDefaultMine` (Investment Options, 0317; We Care, 2027-01-02, migration 0495). Whose tasks the list shows is one rule,
`tasksView` in `lib/tasks/default-view.ts`, for the page, its export and saved-filter counts: with no `view`, the viewer's own, unless the
address is about somebody else's work (assignee, assigned_by, branch, approval, …). **A link that counts everyone's tasks must send
`view=all`**, or it opens on the viewer's own in these firms.

## Tasks — one status, outside and inside (one firm only)

We Care, 2027-01-01, the firm's rule. Firm switch `taskRowStatusSync` (ARN-249212, migration 0493; needs `taskFinancialWorkStatus`
and `taskRowWorkStatuses`): the task's own Status and the Status of its request rows follow each other, Financial and Non-financial.
The rules are `lib/tasks/row-status-sync.ts` (pure, tested); the server applies them, so the list, the page, the board, bulk, the
sheet and the app all get them.

- **Outside → inside** (`rowsFollowTask`, task PATCH and bulk): the rows take the task's status. With several rows, a finished one
  (Completed, Rejected …) keeps its own; reopening takes back the rows finished with the task. A plain Cancelled reads Not Solved.
- **Inside → outside** (`taskMoveForRows`): all rows alike → that status; some still being worked → In Process; all finished →
  Completed (Link Approved when every done row is). A row that closes the task asks the reason; one sent without it (the app) is saved.
  Edit requests moves the task only when the rows' statuses changed; a new task takes the status marked on its rows.
- A row with nothing marked reads the task's status (`rowsRead`), as does a lone row that disagrees on whether the task is finished.
- **Business Entry** (row only) reads In Process outside. Completing the task makes it Completed, which keeps the entry. The
  task moved back or reopened never pulls a booked row back; only the row's own Status, or the task rejected, takes the entry out. An entry cancelled with its task comes back with it, never twice.
- A new writer of `tasks.status` on a request task must go through `rowsFollowTask`.

## Business Entries — Sheet view (one firm only)

We Care, 2027-01-01. Firm switch `businessEntrySheetView` (on for ARN-249212 by migration 0491).

- `?view=sheet`, one row per entry, 100 rows, for `data.sheet` and a role that manages entries. Each row is the
  entry's own PATCH with `expected` (409 `conflict`), so a status change counts the business and books its SIPs as
  on the form. Columns, cells and the body are `lib/sheet/entries.ts`.
- Client, product, schemes, amount and folio are changed on the entry's page; the cheque opens only for a
  Physical platform.

## Tasks — the work statuses on every task (one firm only)

We Care, 2027-01-01. Firm switch `taskAllWorkStatus` (on for ARN-249212 by migration 0482; needs `taskFinancialWorkStatus`): the
Status box of a task that is not Financial offers Started, In Process, Link Sent, Link Approved, Link Not Approved and Not Solved
beside Completed and Cancelled (not Rejected). Started replaces Open and In Process replaces In Progress (an open task reads
Started, an in-progress one In Process) and
Blocked is not offered: it shows only where the CRM blocked the task (Need information). The board says the same. The list's
Status filter and the Advanced filter offer these choices (`lib/tasks/status-filter.ts`): a plain one matches the task's own
status, a step the tasks whose box reads it, by a SQL twin of the box that a test holds to it. `statusBoxOf` (`lib/tasks/status-choices.ts`) is the one list for the task page, the Tasks
list and Sheet view. On such a task a step shows only while the task's status is the step's own (`stepShown`); a plain status picked
over a step is sent with `workStatus: null`. Zoho write-back sends what the box shows. Web only.

## Team Chat

The people of one firm write to each other, one to one or in groups, and send
files (2026-12-26, migration 0420). The chat icon in the top bar opens a panel
beside the page that stays open from page to page. There is no page and no
sidebar item. Code: `src/lib/chat/` (rules · service · http · client),
`/api/chat/*`, `src/components/chat/`. Not the assistant's chats (`ai_chats`)
and not WhatsApp with clients.

- **A chat is open only to the people in it.** Being the owner opens nobody
  else's; everyone else gets a 404. Every read and write goes through
  `lib/chat/service.ts`, which checks membership. Someone added later sees the
  earlier messages; someone who left or was removed sees nothing.
- **Permission "Use team chat"** (`chat.use`): every staff role, never a client;
  the owner can untick it. Each route checks it (`tests/team-chat.test.ts`
  counts), and `teamMember()` gives the same answer in SQL for other people.
- **Groups**: the creator is admin; admins rename, add, remove and make admins;
  anyone may leave, and the last admin leaving hands it on.
- **Every change takes the room's next number** (`nextRev`, which locks the
  room row), so the panel asks for "everything after N" every 3 seconds and
  never misses a message or a deletion. A new kind of change must take one too.
- **A send is idempotent** on `client_key`: "Try again" never posts twice.
- **Files**: 5 a message, 25 MB together, no programs; the type is read from the
  bytes, and only real pictures and PDFs open in the tab.
- **Taking back one's own message is a PATCH**, not a DELETE: "Delete records"
  is about the firm's records.
- **Alerts** reuse the bell's pop-up and chime (`alertNew`), never a bell row per
  message; a muted chat and the one being looked at stay quiet.
- **On the phone** (`lib/chat/phone.ts`, 2027-01-01): a message, a new group and
  being added to one reach the phone with the app closed, a few seconds after
  sending and only if still unread. A new way to write in a chat must call
  `tellPhones`. See "Phone alerts".
- No editing, mentions, message search or calls.

## Phone alerts

Every bell notification also goes to the person's phone, whatever its kind and
wherever it was raised (the firm's ask of 2027-01-01; before, a fixed list of
kinds every five minutes). `workers/phone-alerts.ts` runs
`deliverMobileAlerts` (`lib/notifications/mobile.ts`) every 20 seconds for
firms with a signed-in phone.

- **Claimed before sending**, so an alert goes at most once; the bell row stays
  whatever happens. Nothing read, archived or older than an hour is sent, and
  more than three at once for one person become one line.
- **10 pm to 7 am (India) is silent** except a task or meeting reminder, whose
  time a person chose.
- **Never an insert that skips the bell to reach a phone**: write the
  notification, the worker does the rest. Text is scrubbed (`lib/push/scrub.ts`).
- **Android needs the store build with Firebase (1.9.2 on)**; that build also
  carries the sound and channels `pushMessage` (`lib/push/expo.ts`) names.
  Older installs are sent the phone's default sound and no channel.
- **One sound, the firm's** (`mobile/assets/sounds/aina_alert.wav`). An iPhone
  installed before 1.9.2 gets it from the app update, in the app's own
  Library/Sounds, and then registers as "1.9.1+sound". A new sound needs a new
  file name: a phone keeps the one it has.

## RFQs — quotes from insurers

Flag `insuranceRfq`, on for We Care only (the firm's rule of 2026-12-31: no
other firm sees any of it). Code: `src/lib/insurance/rfq/` (migrations 0443,
0444). A request belongs to one insurance opportunity and is worked on its
page (`RfqPanel`); `/dashboard/insurance/rfq` lists them all (list, board, how
each insurer answers), access following the client.

- **Renewal RFQs** (`renewal.ts`): general and health policies only, never
  life. By hand from the policy or the Renewals page; by itself so many days
  before expiry when the owner sets it on the RFQ page (off by default, 100 a
  run, every six hours). One per policy per due date. Nothing is mailed until
  someone presses Email insurers.
- **Won** (`settle.ts`): the old policy becomes `matured` and its
  `insurance.renew` audit row carries `renewedPolicyId`, which `renewEvents`
  leaves out so the premium counts once, on the new policy. The same policy
  number renewed keeps its row, a year on. **Lost**: the old policy lapses with
  the lost reason once its grace is over, not before.
- **Quotations** (`quotations.ts`, `/dashboard/insurance/quotations`, same
  switch and right): the client's side of the same records, no tables of its
  own. One row per insurance opportunity with a premium on it, from its RFQ or
  entered on the Quotation step: Not sent, With client, Expired, Client
  approved, Policy issued, Not taken (`quotationStatus`). "Mark sent" on the
  opportunity is for a comparison that went by WhatsApp or by hand.
- **Reminders** (`scan.ts`, in the task reminder scanner) are notifications
  only, once per date, never a task.

## Meetings — attendees and action items

**View Timeline** (2026-12-18, migration 0380): the meeting page's button opens the shared popup (`components/common/TimelineDialog.tsx`) over
`GET /api/review-meetings/[id]/history` (`lib/review-meetings/history.ts`, wording in `history-format.ts`; access = opening the meeting,
`canSeeMeeting`). **Written by the database**: the `review_meetings_record_history` trigger writes one `meeting_history` row per creation and per
edit (status, date & time, duration, mode, location, subject, type, client / lead / family / "with", RM, notes, outcome, next review date …;
attendees, action items and files as short name lists, so the task id an action item gains on first save writes nothing). Never write
`meeting_history` from application code; to track another column add it to the trigger in a NEW migration and to `history-format.ts`. Who is
the signed-in person (`app.user_id`); no one reads "System". A meeting made before 0380 shows its creation from `created_at` and the audit
trail, and says its earlier edits are not itemised.
**With "Other"** (2026-12-04, migration 0313): "Who is the meeting with?" also offers Other — someone who is not a
client, lead or family — with the name typed (`review_meetings.with_name`; exactly one of investor / lead / with_name).
It raises no `review_meeting.scheduled` event, its tasks are `internal` ones (`meetingTaskSubject`), and it has no prep
pack, portfolio review or next review date. The form moves the meeting type to New Meeting (Review meetings count toward
review targets). A new query that names a meeting reads `COALESCE(i.name, l.name, m.with_name)`.
**No Family choice** (2026-12-31, every firm): New meeting offers Client · Lead · Other, on the web and in the app. The
family page's "Schedule family review" still opens it (`?familyId=`) with the head picked as the client and sends
`familyId`, so it stays a family review. The API still takes `familyId` (that button, and older app builds).

**Statuses a person can pick** (2026-12-02, `lib/review-meetings/status-choices.ts`): the meeting's Status box and
the list's "Set status" offer Scheduled · Completed · Cancelled, and so does New meeting's Initial status. A meeting
created Completed or Cancelled is a RECORD, like an import (`isRecordOnlyStatus`, `POST /api/review-meetings`): no reminder
task, no `review_meeting.scheduled` event (so no client confirmation workflow), no lead-journey advance, no joint-meeting
notice and no double-booking check.
Confirmed, In progress, Rescheduled and No-show are not offered but stay valid values — older meetings, imports,
the board, the list's filters and the client / lead timeline control still carry them, and a meeting that has one
keeps showing it in its Status box (`withCurrentStatus`).

`review_meetings` (the Meetings module). Two rules since 2026-10-01:

- **Attendees are looked up**, not typed: team members, clients and leads from
  `GET /api/review-meetings/attendee-search` (client and lead results go
  through `investorScopeSql` / `leadScopeSql`), or a typed guest for someone
  outside the CRM. Each entry in the `attendees` jsonb carries `kind` + `refId`
  (`lib/review-meetings/attendee-kinds.ts`), and that is what shows the meeting
  to the person: a team member gets it in their meetings list (RM filter), the
  list API, their calendar and the RM dashboard's Upcoming 7 days, and may open
  and edit it (`hasUserAttendee`; cancelling stays with the owner). A client or
  lead sees it on their own record. Query with `attendeeIs` /
  `attendeeIsAnyUser` (`lib/review-meetings/attendees.ts`) — never read only
  `rm_id` / `investor_id` / `lead_id` for "my meetings". Older rows have no
  `kind` and read as guests.
- **An action item IS a task.** Each row has an owner (any active team member)
  and a due date, and `syncActionItemTasks` (`lib/review-meetings/sync.ts`)
  creates its task on the first save — not on completion. Editing the row edits
  the still-open task; removing the row cancels it; the row stores the task id,
  which the API returns so a second save never duplicates. Assignees are
  notified (`task.assigned`), and team attendees newly added get
  `meeting.attendee_added`.

**Delete** (2027-01-01, every firm; `lib/review-meetings/purge.ts`): any meeting, completed or recorded too, from its page, the
list's ⋯ menu or the selection bar (bulk `delete`, all or nothing). Needs Delete records and the right to manage that meeting. A
completed one gives back the review it recorded and its booked next review; tasks stay, unlinked. Cancel keeps the meeting.

**Upcoming and Past page on their own** (2026-11-25): the page splits them in SQL (upcoming = scheduled / confirmed
and still to happen), counts each, and reads 25 rows of each (`upage`, `ppage`; `Pager param=`). The old read took 200
meetings and showed only the first 50 past ones, with no way to see the rest. Today's agenda has its own query (India
date). A filter change drops both page params, and each table is keyed by its page so a ticked row never follows you.

- **A completed meeting is the client's review, however it is recorded**
  (2026-12-08). Completing a scheduled meeting, bulk-completing, creating
  one already "completed" (New meeting form) and the Excel meeting import
  all run `applyMeetingCompleted` (`lib/review-meetings/complete.ts`): the
  client's last / next review, the family's, the next review booking. Review
  dates only move FORWARD (an older meeting never pulls them back) and a
  meeting marked done ahead of its time counts as today. Migration 0326
  corrected the clients the create paths had left "review due".

The meeting page has no notes box and no Outcome card (removed at the firm's
request), so completing a meeting no longer creates a "write up your notes"
task. The columns and the server's outcome → lead-journey logic are untouched.

## Meetings — a branch head's Team dropdown (2027-01-02, We Care)

Switch `meetingTeamFilter` (migration 0497, ARN-249212), for a branch head (`isBranchScoped`) only: **Team** at the top of
Meetings lists All and each member of their team with their scheduled + confirmed meetings, owned or attended
(`lib/review-meetings/team.ts`, `?team=`). The team is the head's **desk** (`users.desk_id`, Settings → Desks; We Care's
Anand 1 / 2 / 3) when they are on one, else their branch. All = that team, themself included, and is what the page opens
on. The list, Today's agenda, Kanban and the export follow it; the RM filter, the Advanced filter's people and Reassign RM
offer the team alone. It only narrows: what they may see is still `meetingScopeSql`.

## A meeting with a family — a per-firm switch (2027-01-02)

Ahpal Financial Services. Firm switch `meetingWithFamily` (group Families; on for ARN-320014 by migration 0499). "Who is the
meeting with?" offers **Family** (every other firm has Client / Lead / Other only): search a family, then **Client name who
attended the meeting** (any member, head included; changeable on the meeting page). Stored as `family_id`, `investor_id` = the
one who attended and `with_family` true, so reminders, events and RM behave as for that client.

- **Every member's profile has it** (`lib/review-meetings/family.ts`): lists, counts, last / next meeting, client master,
  mobile. A new per-client meeting query must add `familyMeetingOfSql` / `ownOrFamilyMeetingSql` beside its `investor_id` test.
- **Completing it** is every member's review (the existing family propagation) and, unlike a one-person meeting, their
  last contact too. It is still ONE meeting on dashboards and targets.
- Membership is read as it stands: a member who leaves the family loses its meetings (unless they attended). Web only for
  booking. A family meeting is not the older family page review that merely carries a `family_id`.

## Client review reminders — turned off

The automatic "Portfolio review due — <client>" task and bell alert (the
hourly `review-due-reminder` worker) were turned off for every firm on
2026-11-17 at the owner's request; migration 0263 cancelled its open tasks
(remarks marker `[review-due:…]`) and marked its alerts read. The review date
(`next_review_at`) still shows on the client, the dashboards and the Families
"Review due" filter. Do not put the worker back.

## Client login — clients see their own investments

`/client` (migration 0364, `src/lib/client-portal/`, APIs under
`/api/client/`, pages under `src/app/client/`). Built 2026-12-16 from a
research pass on what Indian MFD client logins offer and what SEBI, AMFI and
the DPDP Act allow a distributor to show.

- **Off until the firm switches it on** (Settings → Client login,
  `client_portal_settings`), and staff can switch one client off from the
  client page's ⋯ → Client login (`client_portal_status.disabled_at`, which
  also ends their sessions). The same dialog invites by WhatsApp (the RM's
  own, a wa.me link) or email and records `invited_at`.
- **Sign-in is a code to the contact already on the record** — never a
  password, never a contact the client types in fresh. Mobile matches on the
  last 10 digits, email lower-cased. 6 digits, 10 minutes, 5 tries, 60 s
  between sends, 5 an hour; only the hash is stored. Several clients on one
  number (a family) get "who is signing in". Outside production with no SMS/email
  configured the code is printed in the server log.
- **Signing in never says who is a client.** Every number typed gets a
  `client_login_codes` row (a stranger's holds a code nobody was sent and
  nothing can match), so the waits, tries left and expiry read the same; the
  code goes out with `after()`, so the time taken does too. A new answer on
  this path must be the same for both (`client-login-privacy-db.test.ts`).
  Rows older than a day are erased nightly.
- **The session** is `mfd_client` = `<tenant>.<token>` (only the token's hash
  is stored, `client_sessions`): 30 minutes idle, 12 hours at most. It is not
  a staff session — `/dashboard` still needs `mfd_session`. Every client API
  goes through `clientForApi()` / `readClientSession()`; `check:rbac` skips
  `client/` for that reason.
- **Family**: the head sees minors always, and an adult member only once that
  member shares from their own Profile (`client_family_shares`, DPDP consent).
  A member sees only themself. Writes (goals, links, requests) only for
  yourself, or by the head for a minor (`mayEditFor`).
- **Goals ARE the CRM's goals.** A client adds one (`targetMode` today, the
  firm's 12% / 6% defaults, the RM is notified) and links folios and SIPs with
  a % through the same `linked_folios` / `folio_allocations` /
  `linked_sips` / `sip_allocations` columns, capped at 100% per holding
  across goals; `recomputeOneGoal` then runs. No scheme recommendations.
- **The Goals pages are a route** (2026-12-17, the firm picked design "Goal
  GPS v2"): `/client/goals` draws each goal as a stop on a road (evenly
  spaced, each with its date — a time scale crushed every near goal into one
  corner), goal cards with a ring, and "Not linked to a goal" with inline
  linking; `/client/goals/[id]` adds the arrival month, milestones and a
  what-if (SIP, yearly step-up, return ±2 points) with a path chart. One
  formula, `lib/client-portal/goal-gps.ts` over `goal-planning/calc`, with
  the goal's glide-path rate and no step-up for today's plan, so the client's
  status equals `computeGoal()`'s (tested). The what-if's only action is a
  service REQUEST to the RM ("Ask … to set this up"); nothing changes a SIP
  from the client login. SVG ink is hex from `components/client-portal/gps/look.ts`.
- **The portfolio pages** (2026-12-24, from a review of another platform's
  investor login): arithmetic in `portfolio-core.ts` (pure, tested over the
  CRM's own valuation), market data in `portfolio.ts`, cards in
  `components/client-portal/PortfolioParts.tsx`.
  - **1-day change** needs the NAV before the latest: `upsertNavs` keeps it in
    `scheme_nav.prev_nav` (migration 0402). Blank unless 90% of the money has
    both NAVs; says "in 1 day", never "today" (NAVs come out at night).
  - **The 12-month chart** values each month's own units at that month's last
    NAV (`scheme_nav_monthly`, platform-shared, filled from AMFI's NAV history
    by the `nav-month-ends` job, 09:30). Only a holding whose history is
    complete has a past; the rest is left out and counted under the chart, and
    past half the money there is no chart.
  - **Tags**: a fund's running SIP (matched by scheme name and folio, and by
    neither when two could fit) and its goals. "No goal linked" only to a
    client who has a goal.
  - **Whole family** (`/client?who=family`): for the head, over
    `session.members` only, so an adult who has not shared is never read.
  - A fund held under a year shows its gain "so far", never a yearly rate.
  - **Invested, gain and XIRR** (`portfolioTotals`) cover the funds whose whole
    history is on record; one line under the tiles says how many. With every
    history complete they equal the CRM's own figures (tested).
- **Reports** also has a table-report renderer of its own (`report-pdf.ts`,
  `serveTableReport`): SIP / STP / SWP, dividends, tax-saving (ELSS) and the
  portfolio on a past date. Each is offered only to a client who has something
  in it. STP and SWP have no register, only instalments, so they say when they
  last ran, never that they are running. The past-date NAVs come over the
  network, between two transactions.
- The other **reports** reuse the staff renderers: valuation
  (`renderValuationStatementPdf`), capital gains by FY
  (`renderTaxPackagePdf`), goal (`renderGoalPdf`), and the transaction
  statement page (`loadAccountStatement`). Every download is audited
  (`client_login.download`).
- **Requests** go through `openServiceRequest` (max 5 open; a complaint goes
  to the compliance officer, else the owner). **Privacy rights** go through
  `createPrivacyRequest` with the compliance officer as actor.
- **Every page carries the distributor chrome**: firm, "AMFI-registered
  Mutual Fund Distributor", ARN, the market-risk line, Disclosures, Privacy
  notice, SCORES, SMART ODR. Never "adviser", "planner" or "financial plan";
  never a commission figure. A value nobody has is "—", never ₹0.
- One transaction runs one query at a time: in these loaders, await in
  sequence — never `Promise.all` on the same `tx`.
- **Orders through NSE** (`/client/orders`, `lib/client-portal/nse.ts` +
  `nse-core.ts`, APIs `/api/client/nse/…`, migration 0366): the client
  invests once, starts a monthly SIP on an approved mandate, or withdraws from
  a holding NSE lists by ISIN. Off until the firm switches it on (Settings →
  Client login → Orders through NSE: which kinds, largest order, default
  ₹5 lakh); needs the firm's NSE orders on and the client's UCC. For yourself,
  or the head for a minor (`clientForNse`, same rule as goals).
  - **Execution-only**: the client ticks the declaration
    (`executionOnlyText`), the order goes with NO EUIN
    (`placeOrder(…, { client })`), and the row says `placed_via
    'client_login'`, `placed_by_client`, `execution_only`. Staff see "By the
    client".
  - **No advice**: the client names the fund (regular plans only,
    `isDirectPlan`); nothing is suggested. A fund riskier than their profile
    (`suitabilityWarning`, from `mf_schemes.scheme_category`) needs their
    "I understand"; the API re-checks (409 `needsRiskAck`).
  - **NSE's page does the approving**: a purchase asks how to pay (net
    banking, UPI, a covering mandate) and the client goes to NSE's payment
    link; a SIP or withdrawal goes to NSE's authorisation link. Waiting orders
    sit on top of Orders with "Approve on NSE" / "Choose how to pay". The same
    sync, reminders and follow-through as a staff order; the RM is notified
    (`nse.client_order`). Every attempt is audited (`client_login.nse_order`).

### Teams links on online meetings

Firm flag `teamsMeetings` (We Care, migration 0439) plus a connected Microsoft
365 account (Settings → Integrations → Microsoft Teams, owner only; provider
`microsoft_teams`, encrypted). Code: `lib/integrations/teams/`.

- An ONLINE, scheduled meeting saved with a blank link gets a Teams link.
  `prepareTeamsLink` runs BEFORE the save, `syncTeamsMeeting(s)` after an edit:
  never call Microsoft inside an open transaction.
- `review_meetings.teams_meeting_id` marks a link we made. Moving the meeting
  moves it; cancelling it or changing the mode removes it. A link somebody
  typed is never touched.
- A Teams failure never blocks the save: the API returns `teamsError`.
- The Teams title never carries the client's name.
- Not covered: the public booking page and the `schedule_meeting` workflow step.

### The day's MF business to Teams

Firm flag `dailyBusinessMessage` (We Care, migration 0440; it replaced their
n8n + Zoho message). Code: `lib/business/daily-message/`, worker
`daily-business-message.ts`, card in Settings → Integrations (owner only).

- Figures: `getDayMfBusiness` (`lib/metrics/entries.ts`) — what the team
  ENTERED for the day, so a Draft entry counts here (unlike the dashboards);
  cancelled and rejected ones do not. Purchases and switches are the lumpsum;
  SIP is the amount as booked. The client's RM gets it.
- One saved webhook address (encrypted, never sent back to the browser): a
  Teams Workflows address gets an Adaptive Card, any other (n8n) gets JSON with
  `text` and `html` ready to post.
- Once a day at the firm's time; the day is claimed before the send and given
  back on failure, at most three tries. Saved after today's time: starts
  tomorrow.
- **The birthday list** (flag `dailyBirthdayMessage`, We Care, migration 0494)
  is the second message of the same code: every function takes a `kind`
  (`DAILY_MESSAGES` in core.ts), each with its own flag, saved address and
  time. Under each RM's name, every live client (`aliveClient`, so a dormant one too,
  unlike the header cake) who is a person: `hasBirthdaySql` goes by the client
  type AND the PAN's fourth letter, since imported HUFs can be typed
  individual; a day with none says "No birthdays today.". Another
  message = a row in `DAILY_MESSAGES`, a branch in `buildMessage` and a card.
- **The meetings** (flag `dailyMeetingsMessage`, We Care, migration 0496, words
  in `meetings.ts`), at 21:00: meetings completed today, those still to happen
  tomorrow, each under its RM, and the active RMs with live clients who have
  none tomorrow. A meeting somebody only attends counts as theirs there.

### Secrets never reach the audit log

`recordAudit` runs every payload through `stripSecrets`
(`lib/strip-secrets.ts`): password and token hashes, 2-step keys, saved
connection secrets, by field name at any depth. A new secret column whose name
its pattern misses must be added there. Use the same function on any API or
page that returns a whole user row.

## Fixed deposits

Bank / corporate / NBFC / post-office FDs a client placed through the firm —
`fixed_deposits` (migration 0226), one row per receipt. Code:
`src/lib/fixed-deposits/` (terms · schema · form · service · hooks), APIs
`/api/fixed-deposits` and `/api/fixed-deposits/[id]`, pages
`/dashboard/fixed-deposits` (+ `/new`, `/[id]`, `/[id]/edit`), and the
`ClientFdPanel` section on the client page's Portfolio tab.

- **Maturity maths is pure** (`terms.ts`, tested): cumulative ≥ 181 days
  compounds at the deposit's frequency (quarterly for banks), shorter is simple
  interest, a payout FD returns the principal. The receipt's amount, when typed,
  wins (`maturity_amount_entered`) and may not be below the deposit.
- **Every write runs `syncFdAutomations`** (`hooks.ts`) in the same tx: a live
  FD keeps an `fd_maturity` expected inflow (amount + date owned by the FD) whose
  reminder task reaches the RM 15 days before maturity; renewed / closed early /
  cancelled / deleted cancels it. An ACTIVE FD sets Cross-sell `fd_bonds_ncd` to
  held_with_us and wins the client's open FD opportunity (`onProductBooked`);
  any FD on record passes the opportunity's "Executed" step.
- **Interest payout date** (2026-11-17, migration 0260, `fixed_deposits.interest_payout_date`): the date interest is
  paid — a payout FD's first / next interest date, a cumulative FD's maturity date. The form fills it from the deposit,
  maturity and payout choice (`firstPayoutDate`, terms.ts) until a date is typed; it must fall between deposit and
  maturity (API and form); the FD page shows it.
- **Renewal** is `/new?renew=<id>`: the new row carries `renewed_from_id` and
  the old one becomes `renewed`.
- **Access follows the client** (`investorScopeSql` / `loadViewableInvestor`);
  writes need `investor.edit.*`. Soft delete (`deleted_at`).
- **Every firm sees it** (the owner's instruction, 2026-11-16): migration 0262
  added `/dashboard/fixed-deposits` to every SAVED sidebar list that predated
  it — firm grants, package feature lists, and team members' grants that hold
  Business Entries. A saved list grants only what it names, so a sidebar item
  added later is hidden from every firm on one until a list is updated.

## Insurance premium — typed per payment, stored annual

2026-10-30. `insurance_policies.annual_premium` stays ANNUALISED (every dashboard
reads it so). The Add policy form asks for the premium of ONE payment at the
chosen frequency ("Premium each quarter (₹)", the figure on the policy document)
and stores `annualFrom(amount, frequency)`; editing shows it back per payment
(`lib/insurance/premium.ts`). A "quarterly 10,000" used to be typed into
"Annual premium" and read back as 2,500 an installment. The policy page and the
register show the per-payment figure under the annual one.

## Life Insurance and General Insurance (2026-11-30)

The Insurance module is split in two, for **every firm** (the owner's decision;
it was first asked for one firm). `lib/insurance/segment.ts` (pure) and its SQL
twin `segment-sql.ts` are the only definition — never list the life types again.

- **A side is not a column**: it follows `policy_type`. Life = term, ulip,
  endowment, money_back, life_other. General = every other value, health,
  critical illness and unknown types included, so the two add up to the register.
  It is NOT the Personal / Commercial Lines split of `book.ts` (dashboards).
- **Sidebar**: Life Insurance (`/dashboard/insurance/life`) and General
  Insurance (`/dashboard/insurance/general`) replace the one Insurance item (and
  "Insurance Policies" in the `insuranceFolder`). Both keep the access key
  `/dashboard/insurance` — no grant, package list or Module Control changed.
  `replaces` + `expandReplaced` (`lib/nav/insurance-items.ts`) swap them into a
  saved sidebar or pin where Insurance was.
- **Shared pages take `?segment=`**: renewals, claims (and scorecard), protection
  gap (life gap / health gap), commission, import, the claim form, exports. No
  segment = both. `/dashboard/insurance` stays the combined register, which the
  dashboards' drill-downs open, so their counts still match. A new insurance link
  inside a side keeps it with `withSegment`.
- **Claims** follow the linked policy; a claim with no linked policy is General.
  **Commission entries** follow the policy they name (link, else policy number),
  else `meta.segment` (the page they were recorded from), else General.
- **The policy form** shows one side's types, with a switch at the top; Life
  says "Maturity date", General "Expiry date". A document of the other side asks
  before switching.
- Dashboards, reports and the client page are unchanged (both sides).

## "No of Years Premium Paid" — a per-firm switch (2026-12-04)

Ahpal Financial Services. Firm switch `insurancePremiumYearsPaid` (group Insurance; on for ARN-320014 by migration
0314), **General policy types only** (`lib/insurance/premium-years.ts`, pure and tested). The stored field is still
`policy_term_years`; the form and the policy page call it "No of Years Premium Paid", and the form fills next premium /
renewal due = start + N years − 1 day and expiry = start + N years (no minus one, unlike the ordinary rule). A typed or
document-read date is kept; opening a saved policy changes no date until its start or years are changed. Life policies and
other firms are unchanged. Exports, the import sheet and "Mark renewed" are unchanged.
**Life policies, same switch** (2026-12-11): the expiry / maturity stays start + term − 1 day, but **Next premium / renewal due** is filled
as start + **Premium paying term** − 1 day (`usesLifeDue`, `dueYears` in `termDates` / `followTerm`; the form's link says "Auto from start +
premium paying term − 1 day"). Same keep-what-was-typed rules; a saved policy opens unchanged. Other firms' Life form is unchanged.

## Individual / Floater Policy — a per-firm switch (2026-12-05)

Ahpal Financial Services. Firm switch `insuranceIndividualFloater` (group Insurance; on for ARN-320014 by migration 0315),
Health, Critical Illness and Group Health only (`lib/insurance/policy-basis.ts`, pure and tested). Schedule gains
"Individual / Floater Policy", stored in the existing `details.familyFloater` (so the "Family floater" box is hidden).
Floater: one Sum insured. Individual: no policy field; each member's `details.insuredMembers[].sumInsured`, and their
total is saved as `sum_assured` — with none typed the figure on record stays. Not chosen = the form as before.

## Insured members from the Client list — a per-firm switch (2026-12-05)

Ahpal Financial Services. Firm switch `insuranceMembersFromClients` (on for ARN-320014 by migration 0316), Health, Critical
Illness and Group Health only (`lib/insurance/insured-members.ts`, pure and tested; popup `MemberPickerDialog`). Member name
is chosen from the Client list, or the person is added there first (the ordinary `POST /api/investors` rules: PAN required,
a minor under their own or the guardian's PAN); the row keeps `investorId` and takes the client's gender and DOB. Names read
off a document are marked "Not linked" and block Save until chosen; names a saved policy already held do not. The Insured
address and Nominee columns are hidden (stored values are kept).
**Relation fills itself** (`lib/insurance/member-relation.ts`, pure; `GET /api/insurance/member-relations`): each member's
relation to the policyholder from the family mapping, nominee lists and a minor's guardian link, never from a name or age;
unknown stays blank. Only blank or form-filled boxes are written; a typed relation stays.
**One card per member** (`components/insurance/MemberDetailCards.tsx`, rules in `lib/insurance/member-covers.ts`): for the
same switch the separate "Sum insured & cover details" and "Optional covers" sections are folded into the member's card (an
optional cover is named once for all members) and "Premium details" sits under the members. Storage is unchanged
(`sumInsuredCovers`, `optionalCovers`, matched to a member by name): choosing a client renames their rows, removing a member
removes them, and rows matching nobody are listed apart. On an Individual policy the first cover line asks no second sum insured.

**Life assured, same switch** (2026-12-11): the Life form's "5. Life assured" table also chooses each person from the Client list
(`usesClientLifeAssured`; the same `MemberPickerDialog`, add-client-first and relation look-up), takes gender / date of birth from the
client master, shows age worked out from the date of birth (re-worked on save), and blocks Save on a name not chosen from the list. Life
keeps its table (no member cards, premium section or covers); other firms' Life form is unchanged.

## Policy upload → auto-fill (2026-11-05)

`POST /api/insurance/extract` reads a policy PDF / photo (`lib/insurance/extract/`:
text → regex candidates → the model classifies → every field re-validated and gated
at 0.70) and the New policy form fills from the draft. Rules found wrong in
practice and now pinned by `tests/insurance-extract.test.ts`:

- **The premium is the figure PRINTED for one payment** (`installmentPremium`),
  which the form's field holds as-is. `annualPremium` is only a whole year's
  figure the document itself prints; when only that is found the form divides it
  by the payments a year (`installmentOf`). The two never get confused: the
  basic reader ("Premium payable", "Modal premium", "Total premium" =
  instalment; "Annual premium" = annual), and a mismatch between them is a
  warning, not a silent fill.
- **Frequency**: half-yearly / semi-annual are `semi_annual` (they contain
  "yearly" / "annual", which once made them `annual`). `toFreq`, `toPolicyType`.
- **Policy number** keeps the separators insurers print — spaces, ".", "_", "/",
  "-" (`cleanPolicyNumber`); it used to be dropped for a space.
- Dates read day-first in every shape a policy prints (`toIso`), two-digit years
  included.
- When the model reader fails the route falls back to the basic reader AND says so
  in the draft's warnings — a quiet fallback looked like "the upload fills wrong".
- **A blank box is better than a wrong one** (2026-12-24, "data lands in the wrong
  fields"). The basic reader takes a value only right after its label (lines kept:
  `keepLines`), tells the client's contacts from the agent's by the line, and never
  uses an insurer's mailbox or helpline. Never add a "first one anywhere" fallback.
- **The type follows what is insured**, not a word in the name (`TYPE_RULES` order in
  `to-draft.ts`: "long term" motor and "Griha Raksha" home were filed as Term Life),
  and never leaves the document's own kind.
- The AI reader is also asked for the expiry of general policies, the vehicle / trip /
  property / health boxes (`cover`), nominees and riders. An EMPTY table is never put
  in the draft (it wiped the "Self" row). A new form box it should fill goes in the
  prompt's COVER list and in `COVER_KEYS`.
- The policy's nominees replace rows the form filled itself (client record, earlier
  upload), never typed ones — the first row is what gets saved.

## Agency Master (2026-12-16)

Settings → **Agency master** (`/dashboard/agencies`, below Scheme master): the insurance agencies a firm places business
through — name, code, insurance company, Type of Company (Life Insurance · GIC · Fixed Deposits, stored in `segment`;
"both" stays for agencies already marked so; migration 0425), contact, email, status (`insurance_agencies`, migration 0352,
which filled each firm's list from the agencies already written on its policies). The policy form never offers a Fixed Deposits one. Search, filters, Advanced filter, New /
edit / delete (one, or the ticked rows: `/api/agencies/bulk`), export, and an Excel / CSV import with a sample (`lib/imports/sheet/specs/agencies.ts`). `insurance.view`
reads, `insurance.write` changes; the Settings card follows the Insurance module's sidebar access (it is not a
nav-access item of its own). One code per insurance company (`duplicateReason`). The policy form's Agency & sourcing
section picks from it (`AgencyPicker`) and copies the four values onto the policy, so editing or deleting an agency never
rewrites a policy; saving a policy does not add to the master.

## Company master (2026-12-28)

Settings → **Company master** (`/dashboard/settings/company-master`): the Life Insurance, General Insurance and Fixed Deposit
companies, kept in `master_values` (types `company_life` / `company_general` / `company_fixed_deposit`; not on the Dropdown
options page). Code `lib/product-companies/`, API `/api/product-companies`; `insurance.view` reads, `insurance.write` changes.
Every firm has the General Insurance list (`GENERAL_COMPANIES`, seeds + migration 0426); the other two start empty. The insurer
on the Agency Master (by Type of Company) and on the policy (Insurer, Previous insurer), claim and commission forms is a lookup
into that side's section, with "Add new company" for `insurance.write` (`InsurerField`); a new insurer box uses it. A record
keeps the NAME as text: a rename is carried to agencies only, a delete leaves names as written. A name not on the list (older
records, the Excel import) stays until someone picks another; one read off a policy document becomes the listed name when
exactly one fits (`matchCompany`). It is NOT the **Company Master
module** (`/dashboard/companies`, `lib/company-master`, firm switch `companyMaster`): outside companies and their people.

## The New policy form — family, section order, expiry (2026-11-17)

`/dashboard/insurance/new`. Section order (the firm's, 2026-11-17) is **1 Policyholder · 2 Plan · 3 Schedule ·
4 Proposer, status & remarks · 5 Life assured / insured · 6 cover-specific block (Riders, Vehicle, Trip, Property,
Health cover) · 7 Nominees**, then everything else as before — Policyholder details & address, Sum insured, Optional
covers, Premium, Exclusions, Agency, Receipt. Nothing was removed; `nType` numbers the cover block and Nominees so a kind
without people skips no number.

- **Family panel** (`components/insurance/PolicyFamilyPanel.tsx`, `GET /api/families/lookup`, `lib/families/lookup.ts`):
  find a household (name, code or any member) and pick who holds the policy, or open a client and see their household.
  Each member is one tap from being the life assured / insured or a nominee, with name, gender, date of birth and age
  filled. Members are cut to the viewer's book (`investorScopeSql`); the relation is filled only when the holder is the
  head (the mapping stores relations against the head). A client with a mapped family is never shown a member they cannot open.
- **Save / Cancel sit at the very bottom** of the form in a sticky bar (it used to end the Proposer section, which is now
  section 4); a disabled Save says what is missing. The policy page's header names the policyholder's family
  ("Panchal Family", linked when the viewer may open Families).
- **The first life-assured row is the client** (Self), once per client and only into an empty table.
- **Expiry = start + term − 1 day** (`lib/insurance/term.ts` `expiryFromTerm`: 30 years from 17 Nov 2026 ends 16 Nov
  2056). It follows start / term until a date is typed or read off the document; "Auto from start + term" forces it.

## KYC status — "Validated" beside "Verified" (2026-12-10)

`investors.kyc_status` has a value `validated` the client forms offer as **Validated**, next to `verified` (which the KRA check, the
registrar import and the onboarding step's "KYC Validated" write). They mean the same thing to every rule: **never test
`kyc_status === "verified"` on its own** — use `isKycDone()` / `KYC_DONE_STATUSES` (`lib/kyc/status.ts`) in code and
`IN ('verified','validated')` in SQL. The KYC tracker labels them "KYC Verified" and "KYC Validated" and counts both as validated.
The registrar import and the lead journey never overwrite a Validated client. Text column, so no migration.

## KYC status from the KRA (NSE MF Invest)

Each firm connects its OWN NSE MF Invest (NMF II) API user at Settings →
Integrations ("NSE MF Invest — KYC status", owner only): Login User ID,
member code, API Secret, API Member License Key, Live / UAT. Stored encrypted
in `tenant_integrations` (provider `nse_mf`); the secrets are write-only.
Code: `src/lib/kyc/` (nse-auth · nse-status · nse-client · credentials ·
refresh), migration 0237.

- **NSE must whitelist the server's IP** against that user (up to 4 per user;
  production's Elastic IP, shown on the card, `NSE_EGRESS_IP` overrides). A 403
  is the keys or the IP. KYC_CHECK answers only in Live.
- **Auth** (`nse-auth.ts`, protocol v1.9.6 pp. 5–6): AES-128 of
  `secret|nonce` keyed by PBKDF2(license key, salt), sent as
  `base64(iv::salt::cipher)`. The PBKDF2 iteration count (1000) and hash
  (SHA-1) are AesUtil's — the spec does not print them; they are the first
  thing to check if a correct key set gets 403 from a whitelisted IP.
- **The remark is the meaning** (`nse-status.ts`): Validated → verified,
  Registered → registered, Under process / Not available → pending, On hold →
  hold, Rejected → rejected, Deactivate / Incomplete / CVL MF KYC →
  re_kyc_required. Service down, a failed call, an unknown remark or an answer
  for another PAN NEVER changes the status — it is recorded in `kyc_checks`
  and nothing else.
- **Every answer is history**: a `kyc_checks` row; a change also writes audit
  `investor.kyc_from_kra` and the event `investor.kyc_status_changed`.
  `investors.kyc_status_remark` / `kyc_checked_at` / `kra_name` show on the
  client page ("KRA check", with Check now for whoever may edit the client).
- **Nightly** `kyc-status-refresh` (02:30 UTC = 08:00 IST): firms with the
  daily refresh on; live clients with a valid PAN, oldest check first, every
  3 days until verified then every 30; 400 a firm a night, one call at a
  time, outside any transaction; a refused login stops the firm's run.

## One Policies module (firms with an insurance desk)

Where the `insuranceDesk` flag is on (2026-12-31), Life and General are one
"Policies" menu item and one list, `/dashboard/insurance`, as in the firm's old
insurance CRM. Every other firm keeps its two items.

- Life / General (`?segment=`) and Personal / Commercial Lines (`?line=`) are
  chips on the list; the status and type chips count what those two leave. The
  halves' own addresses redirect there (`lib/insurance/one-policy-list.ts`), so
  keep linking to them with `registerHref`.
- A stored menu (Menu by role, a sidebar someone arranged) that names Life or
  General shows Policies in its place (`onePolicyItem`, `replaces`).
- `lib/insurance/line-filter.ts` is the one `?line=` filter for the register,
  Renewals, Claims and their exports. What a line IS comes from `book.ts`. A
  claim takes its linked policy's line, else the one it was recorded under
  (`details.line`).

## Insurance commission — payin, payout and agreed rates

Flag `insuranceCommissionFlow`, on for We Care only (2026-12-31, migration
0447): the commission flow of its old insurance CRM on Aina's Insurance
Commission page. Any other firm keeps the plain receipts list
(`insurance_commission_entries`, `CommissionLedger`). Code:
`src/lib/insurance/commission/` (`core.ts` rules, `service.ts` access and what
happens by itself, `list.ts` list · tiles · report, `statement.ts`), APIs
`/api/insurance/commissions`, UI `src/components/insurance/commission/`.

- **One row per commission** (`insurance_commissions`): a payin (what the
  insurer pays) goes Pending → Received, a payout (an associate or agency) goes
  Pending → Paid. `amount` is what is expected, `received_amount` what came;
  the difference is worked out, never stored.
- **Agreed rates** (`insurance_commission_rates`) make the commission. The most
  exact rate wins: insurer, then product, then new / renewal. The premium is one
  payment's NET premium, or its OD premium when the rate says so. A payout needs
  the policy's associate (`details.associate`) to have a rate.
- **A new path that writes a policy's status or number must call
  `policySaved`** (`policyRenewed` for a renewal), in the same transaction: issue
  makes the commission once, a cancellation cancels what is pending and claws
  back what was received, bringing the policy back undoes both. Bulk imports of
  old policies do not call it.
- **Access**: `insurance.commission.view`, and the policies the person sees on
  the register plus what they entered. Rates are set by the owner, a branch head
  or someone with `settings.dashboard`.
- The nightly scan alerts once per overdue commission (`alertOverdue`).

## Website complaint form

Each firm gets one public link, `/complaint/<token>` (`tenants.complaint_form_token`,
migration 0227), to put on its own website: Service Requests → ⋯ → "Complaint
form for your website" (`/dashboard/complaints/website-form`). Code:
`src/lib/complaints/` (`submission.ts` reads the form, `web-form.ts` the rest),
`POST /api/public/complaints/[token]`, and `PATCH /api/complaints/website-form`
(owner / compliance: switch off, or replace the link — the old one dies at once).

- **A ticket starts in ONE place**: `openServiceRequest`
  (`lib/service-requests/open.ts`), shared with the CRM's own form — ticket
  number, internal clocks (21 days for a complaint), the `complaint.created` event
  and the client acknowledgement. A website complaint is type complaint,
  channel form, source `website`.
- **It goes to the compliance officer, else the owner** — never the client's
  RM by default, since a complaint can be about the RM. The handler gets a
  notification.
- **It is linked to a client only when the email or mobile typed matches
  exactly one live client**, and the acknowledgement goes out only when it was
  the EMAIL that matched, so the form can never make the firm write to a third
  party. PAN and folio are recorded for staff, never used to link.
- **Abuse controls**: 20/hour per IP (wide on purpose — mobile networks share
  addresses), 60/hour per link, and a honeypot field answered with a fake
  success.
- The monthly complaint disclosure page was removed at the firm's request
  (2026-10-01); `/dashboard/complaints/disclosure` redirects to the register.
  Do not restore it.

## Feedback-link responses are not service requests (2026-12-18)

A response to the feedback link (`/f/<token>`, website / email signature) is STORED as a closed `service_requests` row of type `feedback`
(`lib/feedback/web-form.ts`) because Client Feedback reads it there, but it is not a service request. Every Service Requests list, count, export, global
search and the client page's Service requests list leave it out (`notFeedbackSql`, `lib/service-requests/access.ts`); a by-id link still opens it. A new
Service Requests reader must add the same condition. The detractor alert opens Client Feedback.

## Feedback email after a call or visit — a per-firm switch (2026-12-25)

Shah Financial Services. Firm switch `visitFeedbackEmail` (group Clients; on for ARN-173086 by migration 0413). `POST /api/activities` (web
and app) then emails the client the `feedback_nps` template after a call or visit (`lib/activities/visit-feedback.ts`): not for a call
nobody reached, a note, a message or a lead; one a day per client; through `dispatch()`, so an opt-out blocks it. Sent after the response
and never fails the log. Editing an entry, imports, macros and cadences send nothing.

## Service request form — email never opens a ticket

A client asks for a service through the firm's **service request form**
(`/service-request/<token>`, `tenants.service_form_token`, migration 0238), sent
by link or put on the website: Service Requests → ⋯ → "Service request form for
clients" (`/dashboard/service-requests/website-form`). Code:
`src/lib/service-requests/` (`web-submission.ts` reads the form, `web-form.ts`
the rest), `POST /api/public/service-requests/[token]`, and
`PATCH /api/service-requests/website-form` (`service_request.manage`: switch
off, or replace the link).

- **The service chosen opens a request** (the API still takes up to 6) through
  `openServiceRequest`, so each has its own service ID (`SR-YYYY-NNNNN`), shown
  on the thank-you page. The same client re-sending the same service within a
  day gets the open request's ID back, not a second ticket.
- **Linking** (2026-12-04, `match-client.ts`, pure): the one live client with
  the mobile (any of their numbers) or email typed; several sharing it → the one
  whose name was typed, else the one with both; nobody has either → the one
  client with exactly that full name (one word counts when it is the whole
  name — the firm's decision of 2026-12-04). Ambiguous stays
  unlinked, and the list shows the typed name with "(not linked)". A name-only
  link says so on the timeline and in the notification, and only an identical
  resend is answered with an existing service ID. It then goes to that client's
  RM, else the owner (both notified). The acknowledgement is sent only when the
  EMAIL matched. The complaint form still links by email / mobile only. The form
  asks no PAN or folio. "Other" opens a box for what the client needs. Abuse controls as the
  complaint form: 20/hour per IP, 120/hour per link, honeypot.
- **Incoming email does NOT open a service request** (the firm's decision of
  2026-10-16). It once did, and the firm's own "SIP INSTALLMENT REMINDER" mail
  — whose footer says "bank account" — opened 332 "Bank update" tickets at one
  firm (483 in ten days, 474 escalated). Do not put `imap-poller` → ticket back.
  `scripts/close-auto-email-tickets.ts` (dry run; `--tenant`, `--apply`) closes
  the ones already in a register, never one a person has touched.
  **Service Requests → "Close email requests (N)"** (`lib/service-requests/email-intake.ts`,
  `/api/service-requests/email-intake`, `service_request.manage`) closes every
  open, untouched email-opened ticket in one click, nothing deleted; it shows
  only while some exist. `tests/email-never-opens-request.test.ts` pins that the
  mailbox poller touches no ticket code and that `createServiceRequest` (the
  WhatsApp intake's) cannot be given the email channel.

## Group Code is the client's family — a per-firm switch (2026-12-23)

Ahpal Financial Services. Firm switch `groupCodeFamily` (group Families; on for ARN-320014 by migration 0397). A client custom field of type **Family
(lookup)** (their "Group Code") is drawn at the top of Client details → Identity with **Family head** beside it (`GroupCodeField`), and left out of the
Custom fields card. Picking a family there, or on Add client, puts the client into that family exactly as the Families module does
(`linkClientsToFamily`, `lib/families/link-members.ts` — the ONE way a client is mapped): address, review frequency and RM follow it. Residential status
takes the head's only when the client has none (it is a person's own). `lib/families/group-code.ts`.

- A value naming no single family (code, else a unique name) is kept and the screen says the client was not added.
- **Clear** empties the field and leaves the family membership alone (remove a member in Families). Mapping a client in Families does not write the field.
- Values saved before the switch, and Excel imports, map nobody: pick the family again. Web only.
- `PATCH /api/custom-fields/values` takes `only: [keys]` to save some fields and keep the rest; a card that does not show every field must send it.

## Family details copied to members — a per-firm switch (2026-12-23)

Ahpal Financial Services. Firm switch `familyDetailsToMembers` (group Families; on for ARN-320014 by migration 0400, which also adds
`families.residency_status`). A family's Details gain a **Residential status** dropdown, and a save copies what CHANGED to every live member
(`lib/families/member-details.ts`): residential status, category → the client's Segment, last / next review (a last review never moves back),
and the Group Code (Family lookup field) when the family code or name changes — only where it is blank or held the old one. The Families list's
bulk category / next review / frequency copy too. A blank clears nothing; family notes, first meeting and name / head are not copied (the client
page reads name and head live). Address, review frequency and RM already followed the family (`shared-details`, `head-rm`). A client who JOINS
takes the family's residential status with the address (`joinedInvestorIds`). A new family detail that a client record also holds must be added
to `familyChanges` / `memberUpdate`. Web only.

## A service request for a family — a per-firm switch (2026-12-21)

Ahpal Financial Services. Firm switch `serviceRequestForFamily` (group Service requests; on for ARN-320014 by migration 0390). New service
request then searches FAMILIES (`FamilyRequestPicker`, over `GET /api/families/lookup`) instead of one client, with "Whole family" or
"Selected persons"; a link keeps the single-client search for someone who has no family. `POST /api/service-requests` takes `familyId` (+
`memberIds`, absent = everyone) and opens **one request per person** through `openServiceRequest`, so each stands on that client's own profile
with its own ticket number; remarks name the family and everyone it covers, and only the first request sends the client's acknowledgement.
Only people the caller may open are used (`familyById`, `investorScopeSql`); a member outside the family or the viewer's book refuses the
whole request. Other firms are refused `familyId`. The requests are not linked to each other beyond that remark.

## DPDP — the firm's privacy notice and consent record

The Digital Personal Data Protection Act, 2023 and the DPDP Rules, 2025
(substantive duties from 13 May 2027). The FIRM is the data fiduciary for its
clients and leads; this CRM is its processor. Step 1 of the plan (2026-10-31):

- **Every firm has a notice** at `/privacy/<tenant id>` (public;
  `PUBLIC_PATH_PREFIXES`). The standard text in `lib/privacy/notice.ts`
  fits an MFD; Settings → Privacy notice adds the firm's own purposes and
  recipients and the AI line (`tenants.privacy_notice`, migration 0255). The
  privacy contact is `tenants.dpo` (also in Organisation profile), else the
  firm's email and phone. Any change is a new `version` — version 1 is the
  standard text.
- **Consent is ticked where new personal data is collected**: the lead form
  (`/lf/`), document upload (`/d/`) and the fact-find (`/fd/`) show
  `PrivacyConsentCheckbox`, and their APIs refuse without
  `privacyConsent: true` (`CONSENT_REQUIRED_ERROR`). Every other public page
  shows `PrivacyNoticeLink`. A new public form must do one or the other.
- **The record is `privacy_consents`** (`lib/privacy/consent.ts`): one row
  per consent (source, purpose in the words shown, notice version, IP,
  browser) and per notice first emailed to a client or lead — every email
  footer links the notice (`privacy_url` / `privacy_contact` tokens from
  `dispatch()`, drawn by both footers), so `dispatch()` records the first
  one, in a savepoint. Rows are never edited; a withdrawal stamps
  `withdrawn_at`.
- **Rights requests** (step 2, 2026-11-02): Compliance → Privacy requests
  (`privacy_requests`, migration 0256; `lib/privacy/requests.ts`, rules in
  `requests-core.ts`). Each request is a TASK (subject `compliance`, type
  `privacy_request`) due 15 days before the 90-day deadline; closing the
  request completes it. Identity is checked before anything is shared or
  erased. The data summary (`lib/privacy/summary.ts`, s.11) masks PAN and
  bank numbers and is audited when opened.
- **Erasure follows the law, never just a delete.** `retentionVerdict`: a
  client who holds money or is still a client is refused with the reason; a
  former client's records are kept five years after they left (PMLA) and only
  marketing stops; a client with no financial records, or past the five
  years, is purged (`purgeInvestorsChunk`) with their source lead blanked. A
  lead is blanked in place (`LEAD_ERASE_PATCH` — a test fails if a new
  personal column on leads is not in it) and its messages, notes and tasks go.
- **Retention policy** (step 3, 2026-11-02; `tenants.data_retention`,
  migration 0257; `lib/privacy/retention.ts`, rules in `retention-core.ts`):
  Settings → Privacy notice → Data retention. OFF until the firm picks a
  period, and each choice previews what it would erase tonight. Lost leads
  (lost / not interested / deleted) are blanked N ≥ 6 months after being lost;
  former clients are purged N ≥ 5 years after they left, never while they hold
  money. Runs in the nightly ops scan (≤ 500 leads, 200 clients per firm per
  night), audits the run and notifies the owners.
- **Breach register** (step 3; `data_breaches`, migration 0257;
  `lib/privacy/breaches.ts`, texts in `breaches-core.ts`): Compliance → Data
  breaches. Logging one starts Rule 7's 72-hour clock with an urgent task
  for the Board's report; the page ticks off Board intimation, the detailed
  report and telling the people affected, and builds both texts — the
  person's notice and the Board report — from the recorded facts.
- **No marketing to a child** (step 4, `lib/privacy/minors.ts`): `dispatch()`
  skips a MARKETING send to a minor client (`is_minor`, or a date of birth
  under 18) as `skipped_consent` with the reason, whatever consent is on
  file. Service messages still go.
- **AI is the firm's choice, and never sees identifiers** (step 4,
  `tenants.ai_enabled`, migration 0258; OFF for a new firm since migration 0334 — the
  NDA's clause 4.7 promises it, so do not flip the default back). Every call goes through
  `guardedCreate` in `lib/ai/provider.ts`: a firm that switched AI off
  (Settings → Security) is refused (`lib/ai/firm-switch.ts`), and PAN,
  Aadhaar, Indian mobile numbers, emails, and folio / bank account numbers
  written after their label become placeholders before the prompt leaves
  (`lib/ai/pseudonymise.ts`) and are put back in the answer. Names and
  addresses are masked when the caller says whose they are: `mask: { names }`
  (the one client a request is about, word by word) or `mask: { fields }`
  (rows / tool results — `registerFields` masks name, nominee, address-line,
  folio and account keys; scheme names and staff names stay). The assistant's
  tool loop (`assistant/runner.ts`, the one other place that calls the SDK)
  applies the switch and the masking itself. A new AI call that puts a
  client's record in the prompt must pass `mask`; `tests/nda-commitments.test.ts`
  pins these promises. An uploaded document the user asks AI to read (policy
  extraction) is sent as uploaded — reading it is the purpose — and so only after the
  "AI Document Processing" confirmation (NDA v3.1, `lib/ai/document-consent.ts`,
  `AiDocumentConsentDialog`): the route answers 428 `needsConfirm` without `aiConfirmed=1`,
  writes `ai.document_processing_confirmed` (user, file name, size, SHA-256) to the audit
  log BEFORE the send (a failed write sends nothing), and keeps a document whose text shows
  a full Aadhaar number (Verhoeff-checked) on our own server (`ai.document_kept_local`).
  A new AI path that sends a document must do the same. Phone pushes (`lib/push/scrub.ts`)
  and mobile crash reports (`mobile/src/lib/sentry.ts`) are scrubbed of PAN, Aadhaar,
  e-mails, account / folio / mobile numbers and rupee amounts. Who receives what is
  `docs/SUBPROCESSOR_REGISTER.md` (Schedule A refers to it; keep it current).
  The firm is known from `lib/tenant-context.ts` — set by `withTenant`
  (before its first await, so the caller sees it) and by `noteTenant` right
  after `requireSession` in every AI route. A new AI route must call
  `noteTenant(session.tenantId)`.
- **Required two-factor sign-in** (step 4, `tenants.require_2fa`, Settings →
  Security, owner only after enabling their own). Someone without 2FA gets
  `enroll2fa` from `/api/auth/login` — the password buys only the right to
  enrol (`/api/auth/2fa/enroll`: QR, first code, backup codes, THEN the
  session). An older session is sent to the Security page by the dashboard
  layout; the mobile app refuses until 2FA is set up on the web; disabling
  2FA is refused while the firm requires it.
- **Still to build** (the plan): DPAs between AinaTech and each firm
  (paperwork, step 5).

## Leave — cancelling (2026-12-01)

`lib/leave/cancel.ts` (`leaveCancelCheck`, pure) is the one rule for the list
and `PATCH /api/leave-applications/[id]`. A pending request: the person on leave
or an owner / branch head, any time. An **approved** leave: the person on leave
up to and including the day it starts (India date); once started, only an owner
or branch head — days taken must not return to the balance or change the month's
pay on the employee's own click. Cancelling releases the dates and balance (both
count approved rows only) and notifies the other side (`leave.cancelled`). The
list has a Cancelled tab.

## Payroll (phases 1 and 2)

Team → Payroll (owner, or anyone granted `payroll.manage` / `payroll.view`)
and Team → My pay (everyone's own payslips, tax declaration, expense claims,
loans and incentives). Design and phase 3: `docs/PAYROLL_MODULE_DESIGN.md`.
Migrations 0261 and 0273. Payroll and My pay are NOT in the nav-access
catalog — Payroll is gated by its capabilities, My pay is self-only.

- **The employee is the `users` row.** Payroll adds `payroll_profiles` (PAN
  and bank account encrypted with `lib/crypto`, last digits in clear; work
  state; PF / ESI switches; exit date; the year's opening salary and TDS for a
  mid-year start) and `employee_salaries` (a new row per revision, never an
  edit). Settings are `tenants.payroll_settings` (`lib/payroll/settings.ts`).
- **One engine, `lib/payroll/calc.ts`** — pure, tested
  (`tests/payroll-calc.test.ts`), and run in the browser for the salary
  preview. Every line carries a "why". Statutory rates are dated tables in
  `lib/payroll/statutory.ts` (PF, ESI, PT by state, new-regime tax, the Code
  on Wages 50% check): a change in law is a new entry with its date, never an
  edit — a past month must still work out on the old rule.
- **Days without pay** come from approved UNPAID leave plus attendance marked
  absent / half-day that no approved leave covers (`lopForMonth`). An admin
  override needs a reason and survives recalculation.
- **A pay run** (`lib/payroll/run.ts`): draft → approved (maker-checker: the
  preparer cannot approve unless they are the owner) → paid (locked). An
  approved run's items are frozen JSON; fix mistakes next month. The bank
  file (full account numbers) needs `payroll.manage`, an approved run, and is
  audited.
- Salaries are never visible outside payroll: not on the team list, not to
  branch heads, not to the AI.
- **Phase 2 inputs** (`lib/payroll/inputs.ts`, all read by `calculateRun`):
  - *Loans and advances* (`payroll_loans`): the balance is the principal less
    every instalment recorded on an approved / paid run
    (`result.links.loans`), so reopening a run never recovers twice; someone
    leaving repays the balance; a month too short of pay cuts the EMI, never
    the net below nil. A repaid loan closes when the run is marked paid.
  - *Expense claims* (`reimbursement_claims`): submitted in My pay → decided
    by the claimant's reporting manager or `payroll.manage`, never the
    claimant (`canDecideClaim`) → repaid untaxed, with no ESI / PT, by the next
    run. One bill is never paid twice (claimant + category + date + amount +
    bill number, letters and digits only). Bill images are not stored yet.
  - *Incentives* (`incentive_plans` / `incentive_statements`,
    `lib/payroll/incentive-rules.ts` pure + `incentives.ts`): the measure
    comes from the CRM on the dashboards' definitions — RTA-processed net or
    gross business, net SIP, insurance premium booked, new clients — never
    typed. No RTA data is "nothing to pay, and why", not ₹0 of business.
    Slabs on achievement of the person's KRA target (pro-rated) or on the
    figure; % / fixed / per client; a cap. Worked out → approved
    (`payroll.manage`, not one's own) → paid as taxable pay. Recalculating
    never touches an approved statement.
  - Claims and incentives are ATTACHED to the draft run that picks them up
    (`pay_run_id`); marking the run paid marks them paid and sends a held
    person's back to wait.
  - *Arrears*: a salary revision dated back pays the difference for each of
    the last twelve months already approved / paid, for the days paid, less
    arrears already paid for that month; their Basic attracts PF. A revision
    DOWN is only warned about, never recovered automatically.
  - *Tax declarations* (`tax_declarations`, `lib/payroll/tax.ts`): the
    employee picks the regime and declares; the old regime (`OLD_REGIME` in
    statutory.ts) takes HRA, 80C (incl. their PF), 80D, 24(b), 80CCD(1B), PT.
    After the proof deadline (setting `proofDeadlineMonth`, January) only
    VERIFIED proofs count. Every result carries `tax` with the other regime's
    figure, which My pay → Tax declaration shows side by side. A previous
    employer's income and TDS count in both regimes.
- **Phase 2 outputs**: the run page's "Review before approving" (variance
  against last month, `lib/payroll/variance.ts`; people missing a UAN or ESI
  number) and the PF ECR v2 / ESIC files (`lib/payroll/filings.ts`, approved
  runs, `payroll.manage`, audited). Every result carries `statutory` wages.

## Schemes: Regular Plan, Growth option only — a per-firm switch (2026-12-04)

Shah Financial Services asked for it (migration 0311) and on 2026-12-31 wanted IDCW back: migration 0483 switched it off for
ARN-173086 and `hideDirectSchemes` on, so no firm has it on now. Firm switch `regularGrowthSchemesOnly` (group Schemes).
The rule is `isRegularGrowth` and its SQL twin in `lib/schemes/regular-growth.ts`; `regularGrowthOnly(session)`
(`regular-growth-server.ts`) says whether it applies. It filters on READ — the Scheme Master page, export and
shortlisted report, both sources of `/api/mf/schemes`, the AMC counts, the MF Scheme Catalog — and Sync from AMFI
and manual add / edit take only such schemes. No row is deleted; holdings, transactions and the Zoho import's
matching are not filtered. A new reader of `scheme_master` must apply it. Because every picker is filtered, a
"switch from" or redemption of a Direct / IDCW holding cannot pick that scheme.

**Direct plans left out** (2026-12-11, Ahpal; 2026-12-18, Akshar Invest, migration 0384, ARN-110756; 2027-01-01, We Care, migration 0484, ARN-249212): the lighter twin, switch `hideDirectSchemes` (migration 0343, ARN-320014): only Direct plans
go (IDCW and ETFs stay). Both rules are applied through `schemeRules(session)` + `schemeRulesMasterSql` / `schemeRulesNameSql` /
`schemeRulesRefusal`; a new reader of `scheme_master` uses those, not the Regular-Growth functions alone.

## An IDCW option AMFI calls "Growth" (2026-12-23)

AMFI's NAV file labels some IDCW options "Growth" ("HSBC Multi Cap Fund - Regular Plan - Growth" came twice). `parseNavAll`
renames a "Growth" row to "IDCW" when it has a reinvestment ISIN AND a namesake without one (`relabelMislabelledIdcw`,
`lib/finance/nav-feed.ts`). Never on the reinvestment ISIN alone: AMFI puts one on some real Growth options too. Migration
0398 renamed the rows already in `scheme_nav` and every firm's Scheme Master. Names already written on tasks, entries or
folios are not rewritten.

## Scheme search: plan and option in every name (2026-12-29, every firm)

AMFI leaves the plan and option blank for about 5,600 schemes, so one fund showed as several identical rows at different NAVs.
`/api/mf/schemes` (web and app pickers) completes each name through `lib/schemes/full-name.ts` and lists Regular Growth first; the
picked name is what is saved. What cannot be told stays unsaid, so two IDCW variants may still read alike. `plan=regular` and a
firm that hides Direct plans also drop a row the completed name shows to be Direct. It was Investment Options' switch
`schemeFullNames` from 2026-12-11; the switch is gone. Scheme matching must keep ignoring these words (`schemeMatches`, `schemeNameKey`).

## Which NAV a scheme search shows (2026-12-24)

A NAV is held twice: `scheme_nav` (AMFI, daily) and `mf_schemes.nav` (mfapi, re-read in batches, weeks behind).
Read it through `latestNavSql` / `latestNavDateSql` (`lib/finance/latest-nav.ts`: the later date wins, AMFI on a tie),
never `COALESCE(m.nav, sn.nav)` — the pickers showed two-month-old prices that way.

## Adding a scheme is its own permission (2026-12-31, every firm)

`scheme.add` ("Add new schemes", Customize Access Permissions → Settings) guards **New scheme** and **Sync from AMFI**
(`POST /api/schemes` and `/api/schemes/sync`); a new way of adding to `scheme_master` must ask it too. By default the
owner and compliance hold it, as before (migration 0438 added it to custom lists that had `compliance.edit`). Ticked for
someone else, it also shows them the Scheme Master in the menu and Settings (their Sidebar Access must still include it).
Editing, shortlisting and evaluating a scheme stay with `compliance.edit`.

## SIF strategies in the Scheme Master — a per-firm switch (2026-12-18)

Akshar Invest, and Shah Financial Services since 2026-12-31. Firm switch `sifSchemes` (group Schemes; on for ARN-110756 by migration 0385 and ARN-173086 by 0483). AMFI keeps SIF (Specialised Investment Fund) NAVs in
their own file, `SIF_NAVAll.txt` (codes read `SIF-120`, with Plan and Option columns), apart from the `NAVAll.txt` that fills the shared `scheme_nav`.
With the switch, **Sync from AMFI** also reads it (`lib/schemes/sif.ts`: `parseSifFeed` over `parseNavAll`, `upsertSifSchemes`) and files each strategy in the
firm's own `scheme_master` / `amc_master`: AMC ("Altiva SIF"), name, category ("Equity Oriented Investment Strategies - …"), plan, option. The firm's other
scheme rules (Direct plans left out, Regular Growth only) apply to them. **`scheme_nav` is never written with a SIF**: it feeds valuation and the pickers of
every firm, so a SIF has no NAV in the Scheme Master. A SIF list that cannot be read leaves the rest of the sync intact and the answer carries `sifError`.
They arrive on the firm's next Sync (the migration writes no scheme). A new SIF-like source goes in `sif.ts`, never into `scheme_nav`.
With the switch, a **SIF / SIF Redemption task row** searches these strategies only (`/api/mf/schemes?sif=1`, codes `SIF-…`); a name not
found can still be typed. The Business Entry SIF box is unchanged (typed).

---

## Families made by the CRM itself — a per-firm switch (2026-11-23)

Shah Financial Services keeps its families by hand. The ONLY automatic creator is the RTA
folio import's minors step (`importRtaFolios` step 6: a guardian gets "<guardian> Family" and
their minors are placed in it). The firm switch **`noAutoFamilies`** (`lib/families/auto.ts`,
feature flag in `config/feature-flags.ts`, group Families, editable in Aina Admin, off for
everyone) stops it: the minors are still linked to their guardian (`guardian_investor_id`),
but no family is created and nobody is placed in one. Migration 0283 switches it on for the
firm whose ARN contains 173086 (it sets `app.is_platform_admin`, like any migration that
touches `subscriptions` under RLS). Families people make — New family, Map clients, the
suggestions panel — are never affected, and families already created are not removed. A new
automatic family creator must call `autoFamiliesAllowed(tenantId)` first.

## Families — select many, "Update a field" (2026-11-23)

The Families list has the Clients list's selection: tick rows, tick the page, or "Select all
N matching records" (`GET /api/families/ids`, same filter as the page —
`lib/families/list-filter.ts` is the ONE definition of what the list shows). The floating bar
offers Reassign RM, Next Review and **Update a field** (`MassUpdateDialog` given the family
registry). Code: `lib/families/bulk-fields.ts` (registry shared by dialog and server),
`bulk-update.ts`, `POST /api/families/bulk`, `components/families/FamiliesTable.tsx`.

- Fields: family RM, branch, category, review frequency, next review, first meeting, notes,
  add / remove a tag. Never identity (name, code, head) or derived figures.
- **The same rules as editing one family**: the RM goes through `setFamilyRm` (head + members),
  a review frequency re-works the next review and reaches the members, health is re-scored.
  Only families whose value changes are written; one `family.bulk_field` audit row each. No
  `family.updated` events (a mass edit must not fire hundreds of automations).
- At most 2,000 families per request (`FAMILY_BULK_MAX`); the table says when "all matching"
  was cut. Scope is `familyScopeSql`: a family outside the viewer's book is "not in your book".

## A ticked "View all clients" beats the branch lock (2026-11-23)

A branch head is locked to their branch's clients, but a branch head's role defaults give only
`investor.view.assigned` — so when the owner ticks **View all clients** for them in Customize Access
Permissions that is a deliberate step up, and the lock must not undo it. `isClientBranchScoped` /
`isLeadBranchScoped` (`lib/leads/access.ts`) are `isBranchScoped` minus an explicitly ticked
`investor.view.all` / `lead.view.all` (`hasExplicitGrant`); every client / lead scope (client list,
families, merge, reports, AI) uses them. The dashboards' own lock still follows
`dashboard.view.all_branches`. Found at Shah Financial: Branch Head + Back Office with View all clients
ticked saw one client. A new client scope must use `isClientBranchScoped`, not `isBranchScoped`.

## KYC "pending" for a client who holds units (2026-11-24, Akshar Invest)

`investors.kyc_status` was set only from a registrar CLIENT MASTER ("KYC OK" / Kyc1Flag = Y). A client first
seen in a holdings, AUM or transaction file kept the column default `pending` for ever, so "pending" meant "no KYC
information has reached us" — and the KYC filter listed people with crores invested. Now
`lib/kyc/holder-inference.ts`: after every RTA import (worker, both paths) a client the registrar shows holding units
(AUM > 0, a valued folio, or a processed purchase / SIP) goes `pending → registered` (a fund house takes no
investment without KYC), with the reason in `kyc_status_remark` and `kyc_check_source = 'registrar_holdings'`;
`kyc_checked_at` stays empty because it is NOT a KRA check. Hold / rejected / expired / re-KYC / validated / verified
are never touched, and the NSE KRA check still writes the exact status over it. Migration 0289 backfilled every firm.

**Reading the KYC cell from the registrar file** (2026-11-24, Attitude Financial): `registrarKycOk`
(`lib/rta/kyc-flag.ts`) is the ONE reader — "KYC OK", "Y", "Yes", "Verified", "Validated", "KRA Verified",
"Compliant", "Registered"; whole-cell match, so "KYC NOT OK" / "N" / "Pending" / "Failed" never verify, and an
unknown word reads as not verified. CAMS looks in `fh_kyc` / `fh_kyc_status` / `kyc_status` / `kyc`, KFintech in
`Kyc1Flag` / `KYC Flag` / `KYC1 Flag` / `KYC Status` (they matched one name and one spelling each). And
`importRtaFolios` now makes KYC the CLIENT's, not the first folio's: verified when ANY of their folio records says
so (the first record used to decide, so a client whose first folio row had no flag imported "pending" although a
later folio said KYC OK). Existing wrongly-pending clients are put right by Re-import of the master file.

## SIP Rejections empty for a firm — read the page's note first

A firm gets rows from (a) its transaction feed, when the registrar marks a SIP instalment rejected / failed
(`materialiseSipRejectionRows`), and (b) a separate SIP rejection report file. Akshar's KFintech feed carries
bounces with reasons ("BNKREJ: Balance Insufficient"); a firm whose registrar sends bounces in neither has an empty
page, and that is the data, not a fault. The empty page says which case it is (`feedNote`), and since 2026-11-24 it also
lists the registrar's own status words on the firm's SIP rows (`raw_feed_row ->> 'status'`, kept by the feed parser),
so a bounce worded in a way `normaliseFeedStatus` does not know shows up as a word to add. Rows stored before that
carry no word until their file is re-imported (Re-import on the RTA File Imports row).

**A SIP the register marks rejected is a rejection too** (2026-11-24, Ahpal: one row on the page while the registers were
full of them). `materialiseRegisterRejections` (`lib/rta/sip-rejection-rows.ts`, run with the feed pass after every RTA import
and nightly) gives each non-active SIP whose remarks hold the registrar's words "reject / reversal / mandate incomplete"
("KFintech: Bank Rejection · ceased 12 Mar 2026", CAMS "Three consecutive reversals") one tracker row, dated by the cease date
in those words, keyed `sip:<id>` so it is never added twice; old ones are stamped escalated (no overdue alerts). A plain
Terminated / Cancelled / Expired SIP is NOT a rejection.

**The register import itself lists the rejections** (2026-11-24): WBR49 and MFSD243 are imported as the SIP register, never as a
rejection report, and a rejected registration the CRM never held is left out of the book — so nothing reached SIP Rejections.
`processSipBook` now writes the tracker row at import time for every row `registrarSipState` reads as `rejected` (KFintech Status
"Process / Bank Rejection", CAMS remarks "… reversals" / "mandate incomplete"): one per registration, keyed
`sipreg:<md5 of folio|scheme|start|amount>`, dated by the cease / terminate date, to the client's RM; old ones are stamped escalated.
A Terminated / Cancelled / Expired registration is stopped but is NOT a rejection. `materialiseRegisterRejections` covers SIPs
already stored (their remarks carry the registrar's words).

## Creating a family

The New family form (`/dashboard/families/new`, `NewFamilyForm`) asks for the
head, the name and notes — nothing else (the firm's request, 2026-10-02).
`?investorId=` starts it with that client as head.

- **The name comes from the head.** `familyNameForHead`
  (`lib/families/naming.ts`) applies the firm's pattern (Family settings,
  "{head} Family"), and the API uses the same function, so the form shows what
  is saved. It stays editable for an organisation name.
- **The code is automatic.** `nextFamilyCode` (`lib/families/code.ts`) gives
  the firm's next FAM-#### under an advisory lock; a code typed in another
  shape is ignored.
- **RM, branch, category and review schedule come from the head's client
  record** (`familyDetailsFromHead`, `lib/families/from-head.ts`): the
  client's RM and branch, `segment_tag`, `review_frequency` and next review.
  With no head: the creator, their branch, the firm's default cadence. Every
  create path (this form, Map Family, the unmapped-client and suggestion
  panels) goes through `POST /api/families`, so all of them get this.
- **The family's RM is the head's RM, and members follow it by default**
  (`lib/families/head-rm.ts`, the firm's rule of 2026-10-09). Mapping a
  client into a family gives them the head's RM; making someone head gives
  every member the new head's RM; merging families gives the moved members the
  survivor head's RM; a client created straight into a family gets the head's
  RM unless an RM was chosen (an own-book-only creator keeps their own). It is
  a default, not a lock — a member's RM can be changed on their record. Only
  `rm_id` moves (as the client page and bulk Assign RM do), and each change is
  audited as `investor.rm_from_family_head`.
  A family has ONE RM (2026-10-22): changing the RM of ANY member — head or not — on
  the client's record or by bulk Assign RM gives the head and every member the same RM,
  and the family (`setFamilyRmFromClient`, reason `family_rm_changed`; clearing an RM
  does not propagate). Editing the **Family RM** in the family's Details tab
  (`PATCH /api/families/[id]`) does the same through `setFamilyRm`. The head's RM also reaches the family when a client reaches the
  **Family Mapping** step of the onboarding journey (`blueprints/engine.ts`,
  reason `family_mapping_stage`: a head's whole family, or a member alone).
- **Family mapping has its own permissions** (2026-10-19, "Family Mapping" group
  in Customize Access Permissions): `family.map.view` / `.create` / `.edit` /
  `.delete` — see families, add a client to a family, change a member's
  relationship or head, remove a client. Each is accepted ALONGSIDE the older
  household caps (`family.edit` …, `lib/families/access.ts` `MAP_CAPS`), so a
  customised user who could map before still can. Deleting a whole household
  stays `family.delete`.
  **Assigned only** (2026-10-21): `family.map.view_assigned` ("View assigned families only")
  and `family.map.edit_assigned` ("Edit assigned families only") limit a person to the
  households they are the RM of (`families.rm_id`, which follows the head's RM) — the way to
  give ~10 named people access without opening the whole book. They are opt-in (no role has
  them): tick them INSTEAD of "View family mapping" / the three mapping permissions. When
  ticked without their all-families twin they win over the older household and client caps
  (`viewsAssignedFamiliesOnly`, `mapScope`, `canMapFamily` in `families/access.ts`); the
  family list and every route go through `familyScopeSql` / `assertFamilyEditable`, so a
  household that is not theirs is not found. Starting a new household stays `family.map.create`.
- **Members take the head's address and the family's review frequency** the
  same way (`lib/families/shared-details.ts`, 2026-10-13; see "Client types").
- **A member may have their own review frequency** (2026-12-25, the owner's
  choice: this client only, not the family). The client's edit form and the
  Review cadence card accept it; a value that differs from the family's is
  marked `investors.own_review_family_id` (migration 0409) = the family it
  overrides, so it stops applying if they move, and choosing the family's value
  follows the family again. Every copy of the family's cadence or next review
  must skip such a member (`shared-details`, `member-details`; a family merge
  moves the mark). Add client, the sheet view, bulk update, imports and the
  mobile app still treat the family's as the only one.
- Do not put Category, Relationship Manager, Review frequency or First
  meeting date back on the create form.
- **Address and a typed code — a per-firm switch** (2026-12-16, Ahpal; `familyAddressAndCode`, migration 0367 adds
  `families.address`): New family and the family's Details ask for the household's address and let the family code be typed
  (blank = automatic; a code another family holds is refused). `familySharedDetails` then gives that address to every member,
  head included, instead of the head's; a new address typed on the head's record replaces the family's. Left blank, members
  take the head's address as everywhere else.
  **Same switch, review frequency** (2026-12-21): a member's review frequency is the family's, but an older family with none
  gave members nothing to take. When a client joins such a family (the members route, or Add client with a family) it settles
  on one first — the head's, else the firm's default (`ensureFamilyReviewFrequency`) — and then EVERY member follows it, not only
  the new one. A family that already has one is untouched.

**One relationship list** (2026-12-16, migration 0361): Settings → Dropdown options → Family Relationships edits
`family_relationship_types`, the list every family picker reads (`lib/families/relationship-master`), and the app's
config feed sends the same one. The `master_values` rows of type `relationship` are no longer read. Self / Head stays;
a firm's own relationship is deleted only when no client holds it.

## Client types — the client master follows the type

`investors.investor_category` is the CLIENT TYPE, and the client master asks
for what that type of investor needs (`src/lib/investors/client-types.ts`,
the firm's request of 2026-10-12; extra details in `investors.type_details`,
migration 0233). One list — keys, labels, rules — for the forms, the APIs,
the imports and every label; never copy the enum again.

| Type | Adds | Holding | Nomination |
|---|---|---|---|
| Individual · NRI · Sole proprietor · Other | personal details; NRI: country, overseas address, tax residency, foreign TIN, NRE/NRO; proprietor: business name | single / joint | **yes**, or a recorded opt-out |
| Minor | guardian (name, PAN, relation, DOB, contact); turns-18 date; DOB required, must be under 18 | single | **no** |
| HUF | Karta (name, PAN, DOB, contact), date formed, coparceners | single | **no** |
| Company · LLP · Partnership · Trust · Society/AOP/BOI (+ legacy Corporate) | date and number of incorporation / registration, nature of business, net worth, FATCA/CRS class (+GIIN), authorised signatories, beneficial owners | single | **no** |

- **Only individuals nominate** (SEBI; the firm's rule). Both APIs ignore a
  nominee list for any other type — and never delete nominees already on
  file. A type that cannot hold jointly is saved as Single; Minor sets
  `is_minor`.
- `cleanTypeDetails(type, details)` keeps only what the type uses, so a
  record switched from HUF to Individual sheds its Karta.
- An HUF's or entity's formation date lives in `type_details.entity.formedOn`,
  not `dob` — a company has no birthday.
- Registrar tax-status text becomes a type through
  `clientTypeFromTaxStatus` (CAMS, KFintech, Excel import): "Partnership
  Firm", "LLP", "Sole Proprietorship", "Society" are their own types now, not
  "company". The client book's "corporate" bucket counts company, corporate,
  LLP, partnership and society/AOP.
- `/dashboard/investors/new?type=minor` opens Add client ready for a type.
- **A minor's risk profile IS the guardian's** (2026-10-13, migration 0234).
  The minor links the guardian's client record
  (`investors.guardian_investor_id`: picked in the Guardian section, else
  found by the guardian PAN typed), and two triggers keep the category, score,
  signed date and provisional flag equal to the guardian's — on any write path.
  The forms show it read-only for a minor and never send `riskProfile`.
- **Dropdowns, not free text** (lists in client-types.ts): tax status by type
  (`taxStatusOptions`, defaulted on a type change), marital status, income
  range, household type (Individual · Family · Company · HUF). `withCurrent`
  keeps an imported value the list lacks.
- **A client picker shows the masked PAN** — `/api/search` sends `pan` as the MASKED own PAN (and `pan_display`), never
  the stored column; pickers that read `pan` showed "—" for every client once the raw column stopped being sent. The
  `InvestorLookup` pill and rows now say PAN · mobile · RM.
- **Pincode → city / state fills BLANKS only** (the owner's request of
  2026-11-14; it replaces the 2026-10-14 rule "forms never fill from the
  pincode", which followed a day of form auto-fill that OVERWROTE typed cities
  with India Post districts). On Add client and the client edit form, typing a
  complete Indian pincode (`usePincodeAutofill` → `GET /api/pincode/[pin]` →
  `lookupPincode`) fills a blank city (the district), a blank state and a
  blank country (India) — never a typed value (`lib/pincode/autofill.ts`). A
  typed state that disagrees stays, with a "Use <state>" hint; the pincode
  already on file when an edit form opens is not looked up. `importRtaFolios`
  completes a registrar row that has a pincode and a BLANK (or "NA" / "-")
  city or state (`lib/pincode/fill.ts`); nothing written is ever replaced.
  Never make the form overwrite a typed city or state.
- **Each type sees only its own fields** (2026-10-14), on the client page as
  in the forms: personal fields for a person or minor, adult fields
  (marital status, occupation, employer, PAN–Aadhaar link, anniversary) for
  an individual, the type's own card (Guardian · Karta & coparceners ·
  Entity + signatories / owners · Overseas details · Business), and the
  Nomination section only where `canNominate`. Every "missing" count —
  health score, completeness, compliance gaps, data-quality cards, list
  `gaps=` filters, quick filters, family filters, data hygiene, the
  assistant — goes through `lib/investors/type-rules.ts` (`needsNomineeSql`,
  `missingDobSql`, `panAadhaarGapSql`, `missingAdultTextSql`); never write
  `nominee_name IS NULL` or `dob IS NULL` as a gap again.
- **Removed from the client master at the firm's request (2026-10-13)**: CKYC
  expiry and FATCA expiry (neither expires) and Service tier (the review
  frequency says the same). The columns stay; do not put the fields back.
- **What the family owns is not asked again** (`lib/families/shared-details.ts`):
  a member's address is the head's, and every member's review frequency is the
  family's. Applied with the head's RM (mapping, head change, merge) and when
  the head's address or the family's cadence changes; audited as
  `investor.details_from_family`. The investor PATCH ignores a member's
  address (head has one), shown as "from the family"; a member's review
  frequency may be changed for themselves (see "Creating a family").

## Financial Health Check — filled from the CRM

Picking an existing client on a NEW health check (`/dashboard/financial-plans/new`,
not an edit, not "start from a fact-find") fills it from what the firm already
holds (2026-10-17): `GET /api/financial-plans/prefill?investorId=`
(`financial_plan.view` + `loadViewableInvestor`) over
`lib/financial-plans/from-crm.ts`.

- Profiling: age from DOB; spouse's age and children from the family when the
  client is its head or the head's spouse; the risk profile.
- Assets: mutual funds summed by class — AMFI category (`withSchemeCategories`)
  read with `classifyScheme`, gold by name, hybrid as "other" — and live FDs
  as debt.
- Protection: in-force life (term, endowment, money-back, ULIP, other life) and
  health (health, critical illness, group health) sum assured + annual premium.
- Goals: live goals with the Goals module's current value and existing SIP; a
  goal kept in future rupees comes at 0% inflation (as the fact-find import).
- Only blanks are filled; a second pick swaps what the first one filled; what
  the RM typed stays. Income, expenses and loans are not CRM records.

## A client who leaves — Exited, not deleted

The firm's question of 2026-10-15: a client with no AUM or no business today
may come back, so deleting them (Trash, erased after 30 days) means typing
everything in again. Instead:

- **Mark as exited** (client page → More, or bulk "Update a field" →
  Status): the record keeps its history, family, RM, notes and documents,
  leaves the client list (`live=1`, the list's default — "N exited clients are
  hidden — show", `?exited=1`; a name search or a status filter still finds
  them) and every dashboard count (`aliveClient`). The Delete confirmation
  says so.
- **Coming back is automatic**: after every RTA import a dormant / closed /
  exited client with an inflow transaction (purchase, SIP instalment) in the
  last 45 days dated on or after the day they left is Active again, audited
  `investor.reactivated`, and their RM is told "… is back"
  (`lib/investors/client-return.ts`). Redemptions never count.
- **Dates**: a trigger (migration 0235) writes `exited_at` when a status
  becomes closed / exited and `dormant_since` for dormant, on every write
  path, and clears them when the client returns.
- **Adding the same PAN again** never makes a second client:
  `POST /api/investors` answers 409 with `existing` (`existingClientForPan`,
  merges followed; a client outside the viewer's book has no name), and Add
  client offers Reactivate (exited), Restore (in the Trash) or Open.

## Business Entries on the client page (2026-12-15)

Client page → Portfolio, beside SIPs: a **Business Entries** card (`ClientBusinessEntries.tsx`, rows from
`loadClientBusinessEntries`, `lib/business/client-entries.ts`) listing every entry booked for the client, newest first
(draft and cancelled included, marked by status), each linking to its entry page. One button per TYPE OF TRANSACTION its
lines hold (SIP, Lumpsum, Switch … or the firm's own line label) with the number of entries, plus All
(`lib/investors/business-entry-types.ts`, pure and tested): an entry with several line types counts under each, so the buttons can
add up to more than All. Shown to the roles that work Business Entries; an RM without firm-wide view sees only their own bookings,
as on the Business Entries list. Capped at 200 entries.

## SIP start date and SIP reminder date on a Business Entry — a per-firm switch (2026-12-21)

Akshar Invest. Firm switch `sipEntryDates` (group Business; on for ARN-110756 by migration 0391, which also adds
`business_entry_lines.sip_reminder_date`). A SIP line on a Business Entry then asks **SIP Start Date** and **SIP Reminder Date**
(`BusinessEntryForm`, after the SIP date box). Business Entries only: the New task form follows `sipStartDate` (We Care) alone.

- The start date is the existing `sip_start_date` column, so the SIP book takes it as the SIP's start exactly as for We Care
  (`registerEntrySips`); the form shows it when EITHER `sipStartDate` or `sipEntryDates` is on.
- **The reminder date is recorded, not acted on.** It is kept on the line, shown on the entry page and offered as export columns
  (SIP start date / SIP reminder date); nothing sends or creates a task from it yet. The existing SIP reminders still run from the
  SIP date (the ECS day) in the SIP book. Wire it to a reminder only when the firm says what should happen on that date.
- Both dates are SIP lines only (a line of another type stores neither) and blank is none. Never a tenant id.

## SIP Pause on a Business Entry — months, pause date, start date (2026-12-29)

A line of type **SIP Pause** (Zoho's type, so only firms with `zohoImport` pick it) asks **SIP Pause (Months)** 1–12 and **Pause Date**;
**Start Date** is read-only, the pause date plus the months (month end clamped, `lib/business/sip-pause.ts`), worked out again on the
server (`sip_pause_months`, `sip_pause_date`, `sip_resume_date`, migration 0428). All optional, kept on SIP Pause lines only, shown on
the entry page and offered in the export. **Recorded, not acted on**: no reminder, no change to the SIP book. The Zoho import and
write-back do not carry them yet (an imported pause keeps "Paused N months" in its notes).

## Preferred bank on purchases, Redemption and SIPs — a per-firm switch (2026-12-22)

Shah Financial Services. Firm switch `preferredBankChoice` (group Business; on for ARN-173086 by migration 0396, which also adds
`business_entry_lines.preferred_bank`). A Purchase (lumpsum), Additional purchase, Redemption, SIP registration, SIP modification or
SIP rejection follow-up (the first and last two since 2026-12-28; a lumpsum Business Entry line too, so a Purchase task's bank is
kept) gets a "Preferred bank" box on the New task row
(`meta.request.lines[].preferredBank`) when the member has ANY bank on their profile, even one (2026-12-28; the single `bank_name` fields
count when the list is empty), and on the Business Entry line only when they have MORE THAN ONE (`investors.bank_accounts`); a task's
choice carries into the entry it books. Rules in `lib/investors/bank-choice.ts` (pure): what is stored is a label — bank,
last four of the account, IFSC — never an account number. The list comes from `GET /api/investors/[id]/bank-accounts` (same access as the
client; empty when the licence hides bank details). Optional; web only.
**The registrar master import keeps every bank for such a firm** (`lib/rta/bank-merge.ts`; other firms' import still replaces the list with
the one bank in the file): the bank of every folio row of the client, then each one already on the profile, one entry per account (last four
+ IFSC bank code or name). The file's first stays the main bank. Nothing is dropped, so a closed account is removed by hand on the profile
(the next file that still carries it brings it back). A client with no PAN gets no registrar bank, as before.

## Business Entry — Folio and Units on each scheme row (2026-12-21)

The form no longer has a header **Folio no.**: each scheme row carries its own (`business_entry_lines.folio_no`, which existed). An entry saved before 
keeps its one folio on every row that has none (`initial.folioNo`); on save the entry's `folio_no` is the first row's (one product) or blank (several), 
and a SIP registers with the row's folio first. A **Redemption** row also takes **Units** or **All units** (`units`, `all_units`, migration 0393), 
the same as a Task's redemption row; with either, the amount may be left blank (`lineReady`). Task bookings (`book-business.ts`) now set `all_units` 
instead of writing "All units" into the notes; older entries keep the note.

A **Switch** row takes Units / All units the same way (`takesUnits`, `lib/business/entry-options.ts`). Each row has
**Remarks** (2026-12-30): it is `business_entry_lines.notes`, which tasks and the Zoho import already write, so the form
must send it back on every save.

## Merge and unmerge clients — a permission (2026-12-21)

`investor.merge` ("Merge and unmerge clients", Customize Access Permissions → Clients & Households; `lib/investors/merge-access.ts`,
`canMergeClients`) replaced the hard-coded owner / branch-head check. The Owner / Admin always has it, a Branch Head by default, anyone
else only when ticked (and a Branch Head's can be unticked). It gates every merge surface: Merge Clients (page, merge, system merge,
preview, Unmerge), Find Duplicates, the client page's Unmerge, and the Clients list's Merge (folio transfer). Migration 0394 added it to each
Branch Head's existing custom list. **A new merge route or button must use `canMergeClients`**, never a role list. Not covered: Merge
families (`/api/families/merge`) and the lead merge in Data Clean-up keep their own rules. The person also needs the Merge Clients sidebar
item (Sidebar Access) to reach its page; the item itself now shows to whoever has the permission.

## Business entry dropdowns — Product type and Platform (2026-12-14)

Settings → Dropdown options → **Business Product Types** and **Business Platforms** (`master_values`,
types `business_product_type` / `business_platform`; migration 0350 seeded every firm, keeping platform
names it had typed). Code `lib/business/dropdowns.ts` (pure) and `dropdowns-server.ts`.

- A product type's KEY is stored on the entry. Built-in keys carry behaviour (scheme search, transaction
  types, RTA check); **an added type behaves like "Other"**. Built-ins can be renamed or switched off, never
  removed; an added one cannot be deleted while entries hold it. Show labels with `loadProductLabels`,
  never a literal map.
- A platform is stored by its NAME (text), so renaming or deleting one leaves saved entries as they were.
  The form is a dropdown (no free typing); a value an entry already holds stays on offer.
- Not following the firm's list: the MIS product groups (added types fall under Misc), the workflow-rule
  criteria list, dashboards' own product filter and the mobile app.

---

## Data Clean-up (2026-12-18, migration 0375)

`/dashboard/data-cleanup` (owner; sidebar Data & Admin) — three tabs. Code:
`src/lib/data-cleanup/` (rules · scan · lead-duplicates · whatsapp · access),
APIs under `/api/data-cleanup/`.

- **Fix details**: `rules.ts` is pure and tested. Emails lower-cased, domain
  typos fixed (gmial → gmail); Indian mobiles written as ten digits (a clean
  `+91XXXXXXXXXX` is left alone); ALL-CAPS / all-lower PERSON names re-cased
  (companies, HUF, initials untouched); city spellings and state names
  normalised. Placeholders, landlines and two values in one field are only
  FLAGGED ("Check by hand"), never changed. Nothing is written until the user
  ticks and applies; every change is a `data_fixes` row, and Undo restores a
  field only if it still holds what the clean-up wrote. A PAN-less RTA
  placeholder's name is skipped (the importer owns it).
- **Duplicates**: client duplicates stay in Merge Clients (linked). LEADS are
  grouped on mobile / email / PAN (`groupLeads`, union-find, "Not duplicates"
  pairs in `ignored_duplicates` entity_type `lead`). `mergeLeads` fills the
  survivor's blanks, moves every `*lead_id` row and subject_type `lead`
  task / activity / discovery, and soft-deletes the rest (`__deleted__`); a
  converted lead is never merged away. "Leads that are already clients"
  lists open leads matching a live client — record an opportunity instead.
- **Undoing a merge** (migration 0379): every lead merge writes a
  `lead_merges` row (the rows it moved, the survivor's filled fields, the
  merged leads' stage); "Merged in the last 30 days" on the Duplicates tab
  undoes it (`undoLeadMerge`, POST `/api/data-cleanup/leads/unmerge`). A
  wrongly merged CLIENT is undone from its own page: `ClientMergeNotice`
  ("merged into X" / "Y was merged into this client", `loadMergeLinks`)
  carries Merge history's Unmerge for owners and branch heads.
- **WhatsApp**: Meta offers no "is this number on WhatsApp" lookup, and
  probing numbers risks the sender's ban. Status (`whatsapp_status` on
  investors / leads: on · not_on · null) is LEARNT from the firm's own
  messages: delivered / read / replied / inbound = on; failure 131026 =
  not_on; latest evidence wins. Refreshed by the Vartify webhook per message,
  nightly in daily-ops, and "Check now". Written without touching
  `updated_at`. Shown on the client page as "On WhatsApp".

## COB — change of broker on a Business Entry (2026-12-28, every firm)

A mutual fund line's Type also offers **COB**: units the client already holds move to the firm's ARN. It is stored as a
`lumpsum` line with `type_label` "COB" (`COB_TYPE`, `lib/business/zoho-types.ts`), so it counts in business and targets like
a lumpsum (the firm's choice) and reads "COB" wherever a line's own label is shown. The RTA matcher marks it
`not_applicable` (as it does Zoho's "Broker Code Change in Our Code", which the Zoho write-back also sends for a COB).

## Automatic business entries — a firm's own switch

Settings → Task templates → **Automatic business entries** (owner; `tenants.feature_flags.autoBusinessEntry`,
`lib/business/auto-entry.ts`; absent = on). Off, a Financial task makes no new Business entry (create, clone, edit of
requests); an entry the task already has still follows it. A row set to "Business Entry" (`taskEntryOnStatus`) is a
person's choice and still books, so the switch is not shown to those firms. A new path that books from a task goes
through `lib/tasks/book-business`, which asks.

## Every export starts with Record ID (2027-01-02)

The Export button's Excel and CSV files carry the record's database id as the first column, whatever fields were picked
(`recordId` on each `lib/export/modules` definition, added by `runExport`; not on PDF reports). A new export module
must name it. The sheet imports ignore the column.

## Booked business vs the RTA

Operations does the work the day an RM asks and books it as a **business
entry**; the registrar's feed (CAMS / KFintech) reports what really happened
three or four days later. The two are linked, never added together:

- **Targets count BOOKED business** (business entries). **Incentives count
  what the RTA processed** (the transaction ledger, `lib/metrics/business.ts`),
  plus Operations-confirmed entries for products the RTA never reports (PMS,
  AIF, SIF, bonds …). Both are the firm's decision of 2026-10-02. Since
  2026-10-07 every dashboard's business figure is booked too (see "The
  dashboards").
- **Every mutual-fund line of a counted entry** (`confirmed` / `emailed`)
  carries its RTA outcome (`business_entry_lines.rta_*`, migration 0228):
  pending · confirmed · mismatch · rejected · not_found · not_applicable.
  `lib/business/rta-match.ts` decides it after every RTA import (the import
  worker) and nightly (`daily-ops-scanner`); the rules are pure and tested in
  `rta-match-core.ts`. A transaction settles at most one line
  (`business_entry_rta_matches`); a processed record beats a rejected one (a
  failed payment retried is still business); the scheme is compared by name
  (`schemeMatches`), never by code.
- **Not found is never "no data"**: a line is not_found only once the firm's
  wait (`rtaNotFoundDays` 7, `rtaSipNotFoundDays` 45 — a first SIP debit can be
  a month away) is over AND the imported ledger reaches past it.
- **A rejected line and targets** (`bookedRejectionMode`, Settings → Dashboard
  thresholds): `reverse` (default) keeps it on its booking date and subtracts
  it on the rejection date, so a past day never changes; `drop` removes it from
  the booking date. `lib/metrics/entries.ts` runs every figure over signed lines
  (`sign`, `eff_date`) to do this — a new entries figure must too.
- **SIPs count when booked.** The CRM's own SIP book is not RTA proof (it is
  written from entries): a SIP is confirmed by its first processed instalment
  and rejected by a rejected or bounced first debit of the same amount. A SIP
  top-up has no RTA record of its own and is not checked.
- RTA business that nobody booked counts for the client's RM.
- Business Entries shows each entry's outcome and filters by it (`?rta=`);
  backfill or re-run by hand with `tsx scripts/match-business-rta.ts`.

## SIP / STP / SWP reconciliation (Investment Options, flag `systematicRecon`)

Reports → SIP / STP / SWP reconciliation (`/dashboard/reports/systematic-recon`,
linked from the SIP Book; migration 0320) replaces the team's monthly COMPARE
SIP / COMPARE STP / SWP sheets: every plan, last month against this month, folio
by folio, from the registrar's ledger. `lib/reports/systematic-recon-core.ts`
decides (pure, `tests/systematic-recon.test.ts`); `systematic-recon.ts` loads.

- **Instalments are counted from the ledger's own rules**: processed rows plus
  REVERSED originals, minus REVERSAL rows — right whether or not the reversal
  found its original.
- **The stored type is not trusted for the kind**: a SIP / purchase IN row
  paired with an STP OUT row (same client and folio, the OUT up to 7 days
  before, ±0.1% for stamp duty) is the STP's IN leg; a purchase in a folio and scheme with a SIP
  counts as the instalment only at the SIP's amount — any other purchase there
  is shown as "additional purchase", never counted.
- **The reason is worked out**: bounced (with the registrar's reason, or the
  SIP rejection register's), new, resumed, stopped / completed (SIP book status
  or end date, or a sip_stop row), not due (quarterly …), number of instalments
  (weekly / a fifth week), amount changed, at the registrar, missing, or no
  record in either month. The page shows how far each registrar's ledger
  reaches, because a missing file reads as "missing" rows.
- **The team's action / remark / task** live in `systematic_recon_notes`, one
  row per (month, row key); the task goes to the client's RM.
- **STP legs are STPs only with flag `rtaSystematicLegs`** (migration 0325,
  IO, 2026-12-08). CAMS writes an STP as a switch — source `SO…` "Systematic -
  To …", target `SI…` "Systematic - From …" — and the plain importer stored
  BOTH as a SIP coming in (IO: ~36,000 legs). `systematicLegOf`
  (cams-feed-parser.ts) reads them as STP out / in, plus KFintech's "S T P Out /
  In" and CAMS's 10-character `TRXN_NATUR` column (the daily dBASE files); with
  the flag a re-import also rewrites a stored row's type and direction. Other
  firms still store STP legs as SIPs.

## RTA imports — which client a registrar row belongs to

`src/lib/rta/client-match.ts` (2026-10-08). Both import engines (`import.ts`
for masters and holdings, `process.ts` for feeds) find clients through it.
Never look a client up with a bare `WHERE pan = …`: that made a second client
for someone the firm already had (Ahpal Financial Services, whose client list
was loaded from Excel without PANs, got a registrar twin for nearly every
client).

- **A PAN resolves to its live client.** Merges are followed to the survivor,
  and an Excel-loaded row (`dedup_pan = false`) counts. That client takes the
  PAN slot (`dedup_pan` true on it, false on retired or duplicate rows), so the
  `ON CONFLICT … WHERE dedup_pan` upsert updates it from then on.
- **A PAN nobody holds may adopt a PAN-less client the firm entered**, on an
  unambiguous name only (`nameMatchKey`: any word order, honorifics dropped, at
  least two words). It needs exactly one such client, one person of that name
  in the file, no PAN client already called that, no conflicting date of
  birth, and minor matches minor.
- **A shared name is settled by the date of birth** (2026-11-25, a firm with 10,000+ hand-entered clients): when the name is not
  unique, a registrar row still adopts the firm's PAN-less client if name key AND date of birth are both equal, exactly one person in
  the file and exactly one PAN-less client in the book carry that pair, and nobody holding a PAN has that name and birthday. A
  different or missing date of birth never matches on this tier; two clients with the same name and birthday stay a person's call
  (Merge Clients). Adopted, the client takes the PAN and the registrar's contact, address, nominee and bank details replace the
  hand-entered ones when the registrar sends them (`masterInvestorSet`) — name, RM, family, tags, notes and status are kept.
- **History follows the folio.** When an import moves a folio to another
  client, its transactions and SIPs move too (`former-owners.ts`). An emptied
  placeholder, or a twin with the same PAN, is merged into the client that took
  the folio.
- **Duplicates already in a book**: `tsx scripts/repair-rta-duplicates.ts
  --tenant <id>` (dry run; `--apply`, `--placeholders`). It is heavy on a large
  book, so run it out of hours.
- **An empty PAN-less placeholder goes to the Trash on its own**
  (`lib/rta/placeholder-sweep.ts`, 2026-10-14): after every RTA import and in
  the nightly ops scan, a `NOPAN:` client older than an hour that holds
  nothing, that no row refers to (every `investor_id` / `subject_id` /
  `entity_id`-style column, found from the schema) and that no person ever
  edited is trashed (restorable) and loses its key. Nimesh C Shah had 130 —
  the AUM statement's spelling of clients the folio master had already
  adopted. A placeholder that holds anything stays: Merge Clients suggests
  its PAN twin under "Similar name, one without PAN" (`similarNames` in
  `lib/investors/duplicate-clusters.ts`: spaces moved, one letter off, an
  initial for a word — never a different first name), and a person merges.
- **A client who holds money with the registrar is never in the Trash**
  (`lib/investors/holds-money.ts`, 2026-10-14): a folio with a value or an
  active SIP. Delete (one or bulk) keeps them and says why — merge a
  duplicate, mark a leaver Closed / Exited; every purge (by hand, Empty Trash,
  the 30-day retention purge) skips them; after each RTA import and nightly,
  one found in the Trash is restored (audit `investor.restore`, reason
  `holds_money_with_registrar`). Nimesh's "Thakor Rushin Jitendrabhai"
  (₹28.33 L) had been bulk-deleted with his PAN-less twin.

### How a registrar transaction is stored (the 29 Oct 2026 audit)

`lib/rta/process.ts` `processTransactionFeed` + `lib/integrations/cams-feed-parser.ts`:

- **The key is the registrar's number, checked against the folio.** CAMS numbers
  transactions per AMC, so the bare number collided across AMCs and rewrote the
  first transaction (6,508 rows found pointing at another folio). The upsert now
  updates only a row of the SAME folio; a number already used by another folio
  is stored as `<number>@<folio>`. A file with no number column keys rows on
  their content (`<src>:nk:<hash>#n`), never their line number.
- **A reversal is not new money.** A purchase / SIP / reinvest row with negative
  units or amount (or the word "reversal") is stored `cancelled` with
  `reason_code` `REVERSAL`, and cancels the transaction it reverses (same folio,
  scheme, units, amount, ≤120 days before; `reason_code` `REVERSED`, kept on
  re-import). A switch / STP leg with negative units is the OUT leg (direction),
  not a reversal.
- **Folio numbers are unique only within an AMC** — `pickFolioOwner` /
  `pickFolioForScheme`: one client behind the number → it; several → the AMC
  (or, for CAMS product codes, the AMC letter) decides; still unclear → the row
  is held back with a reason, never guessed.
- **A minor's folio stays the minor's** even when the row carries the
  guardian's PAN (`chooseClient`), and a "X REP BY Y" row never stands up a
  client keyed on the guardian's PAN.
- Every transaction records its file (`rta_import_id`, migration 0252) and the
  registrar's own type / amount / units text (`raw_feed_row`).
- **Nothing is dropped quietly:** every data file in a ZIP is imported (the
  extras become their own import rows); a file with data lines but no readable
  row is `failed`, not "empty"; partial / failed files are re-run after each
  master import and nightly (`runRerunJob`; snapshots only when no newer file
  exists, ≤3 times, ≤20 MB); the password rescan includes password `failed`
  rows, newest first; a mail whose attachment could not be stored is held and
  retried, never deleted. The whole-firm passes after an import run only when
  it landed rows.

### Why the SIP book did not grow after every file was uploaded (2026-11-23, Ahpal)

Several independent causes, each fixed and pinned by `tests/rta-sip-registration-match.test.ts`
and `tests/rta-sip-register-import.test.ts`:

- **A registration is told apart by its START DATE** (`lib/rta/sip-match.ts`, pure), plus the SIP
  day when several share a start date — not by folio + scheme. The old key let a cancelled ₹2,000
  row stop the live ₹5,000 SIP beside it, collapsed two live SIPs into one and added a stopped copy
  on every re-import. A cancelled row now stops only its own registration; a cancelled one the CRM
  never held is left out (history); an undated legacy SIP is adopted; a re-dated SIP with the same
  amount and day that the file does not list is adopted, not doubled.
- **A transfer registration is not a SIP** (`isTransferRegistration`, a deny-list: SO / SI / R / DTP /
  STP / SWP / switch …); it stops only its own registration. Everything else is a SIP, so a new
  registrar word is not silently dropped.
- **A SIP register uploaded under the dialog's default kind wrote no SIPs.** The worker now sniffs
  the header (`lib/rta/sip-kind.ts`, CAMS AUT_TRNTYP + AUTO_AMOUN; KFin TRTYPE + ACNO + FREQ +
  PAIDINST…) and the file name (`isSipRegisterFileName`) — a name only overrides the default pick,
  never a deliberate choice, a rejection report or a master / holdings upload.
- **Re-runs**: a newer file used to cancel an older one's re-run whatever it held, the cap was 3 and
  they ran newest-first. Now a newer file supersedes only when it completed with ≥ 90% of the older
  one's rows, the cap is 10, and they run oldest-first.
- **Parsing**: "Rs. 5,000", ₹, "INR" and a negative amount read; "Half Yearly", "Qtrly", "Annual"…
  read (`normaliseFrequency`); cease dates in 7 spellings; a target scheme of 0 / - / NA is none.
- **SIPs of a closed / exited client are not in the book** (`aliveClient`), so a register full of
  them looked like "nothing imported". The import now counts them and says so in the row-0 note
  (`hiddenSipsNote`). The client KPI strips and the employee totals use `aliveClient` for AUM and
  SIP book too, so they agree with the dashboards.
- **SIP rejections**: the transaction-feed upsert now repairs a stored row's type / date / amount /
  scheme on re-import; the feed parser knows more date / status / reason headers and carries the
  reason; the rejection report knows more column names and skips ₹0 rows; the materialiser is
  NULL-amount safe and looks back by the row's last change, not just its import time.
- Not fixed: dashboards that read `sip_rejections` vs the transactions ledger can differ; a bounce
  in both the feed and a rejection report can double-count; the real registrar vocabulary beyond
  what is listed is unverified without a sample. (The SIP Rejections list was capped at 200 rows with no way to see the rest;
  since 2026-11-25 it pages 50 at a time with a count of the rows matching the filters, the table is keyed by page so a
  ticked row never follows you to another page, and "Select all N matching" fetches the ids from `GET /api/sip-rejections/ids`
  — the page and that route share ONE filter, `lib/sip-rejections/list-filter.ts`; at most 1,000 (the bulk route's limit).)
  A completed file is kept 14 days — re-upload it, or use Re-import on its row, to apply the fixes.

### The SIP book fell with every register imported (2026-12-26, all firms)

- **Live rows are applied first and CLAIM the stored SIP they are** (`planRegister`, `lib/rta/sip-match.ts`); an ended row may
  only stop a SIP no live row of the same file claimed. A SIP rejected and registered again with the same start date is two rows
  told apart by the status alone: in file order the rejected one stopped the live SIP of the last import, and it was never opened
  again. Claiming also keeps two live SIPs of one start date and day apart. An exact repeat of a line is one SIP unless the
  registrar's numbers differ (CAMS AUTO_TRNO, KFintech IHNO).
- **A closed SIP the register lists live is opened** only when the registrar's own words had closed it, or its term is now later
  (`reopensOnRegister`) — never by an OLD register run again after a newer one. One a person stopped stays stopped.
- **Daily SIPs** are `frequency = 'daily'`: 21 debits a month (`SIP_PER_MONTH`). They were stored as monthly.
- **`completeExpiredSips` counts its 120 quiet days back from the last day the registrar's ledger REACHES**, not from today: a firm
  whose transaction file is refused has no instalments for anybody. Migration 0460 reopened what the old count closed.
- **A daily mailback register is only that day's changes** (1–2 rows, or empty). It imports correctly and cannot bring the book to
  the registrar's figure; a full one (ALL registrations) must be requested once. The import says so (`partialRegisterNote`) and
  the SIP Book page compares with the newest WHOLE register.
- **Rows no longer lost quietly**: a line whose empty end cells were cut off is read (feed, AUM, folio master, rejections,
  mandates); a feed line that cannot be read is counted as skipped; `'D'SOUZA, JOHN'` is one cell; a quoted line break does not cut
  a row in two; "12,50,000" in an AUM statement is not 12 (`figure`).
- **Net business is Business Entries, not these files.** What the RTA does to it: a booking whose payment was rejected is taken back.
  That now needs the same AMOUNT (`rta-match-core`); an older SIP failing in the same scheme used to take back a new booking.
- **`scripts/review-firm-figures.ts [--firm name]`** (read only, no personal data) prints both stories for every firm.
- The kept registers (14 days) are re-applied once at the first boot (`rta-reapply-sip-register-2026-12-26`).

### The SIP book counted SIPs the registrar had terminated (2026-11-24, Ahpal)

The book read Rs 4.22 Cr against the client's Rs 3.8 Cr. The 9 Oct 2026 rule recorded the registrar's status
(KFintech's Status column: Terminated, Terminated by Investor, Expired, Cancelled, Process / Bank Rejection) as a label
and only a CAMS cease date stopped a SIP — so a SIP the registrar had terminated stayed `active`, and importing the
register again (even twice in a day) could not correct it. `processSipBook` now stops a SIP on an explicit terminal
registrar status as well (`stopped`; Expired / matured → `completed`); "Live" and a register with no status change nothing.
Re-import the register (RTA File Imports → Re-import) to correct existing rows. Not done: a SIP the CRM holds that a later
register simply no longer LISTS is left as it is — a register can be partial (per ARN), so absence is not a cancellation.

### A past END date does NOT close a SIP — corrected 2026-11-27 (Akshar, Urmi: the book read BELOW the registrar's figure)

The 24 Nov rule below ("CAMS has no Status column — derived …", and migration 0288's second statement) completed a SIP on its
END date alone. That was wrong and is withdrawn: an AMC keeps collecting under an extended registration, and the platform's own
rule (`completeExpiredSips`, `lib/finance/sip-lifecycle.ts`, run nightly) closes a SIP only on POSITIVE evidence — past its end date
(+7 days), instalment history held for the folio, nothing collected for 120 days — because overstating a book slightly, visibly,
beats silently erasing live SIPs. `processSipBook` now ends a SIP only on what the registrar SAYS (a Status, remarks, a cease or
terminate date); the CAMS `TO_DATE` fallback is gone. **Migration 0304** reopens every 'completed' SIP with a past end date that lacks
that evidence (never one the registrar's words ended, never a deceased client's) and recomputes the cache;
`tests/reopen-sips-closed-by-end-date.test.ts` runs the file. Do not put an end-date-only close back.

**A password that "should work" does not open the file** (2026-12-02, Attitude Financial): the importer opens `AES-256 AE-1` archives
(what KFintech sends) with the right password — pinned by building AE-1 and AE-2 archives and opening them, including non-ASCII and
symbol passwords — and says "wrong password" only when the 2-byte check fails, which is exact. So a refused file was locked with a
password the CRM does not hold (a registrar sets one per request). The refused-files banner on RTA File Imports now says how to prove it:
download the file and open it in 7-Zip with your password. The imports list also shows a SIP register's own account of the rows it left
out (`errors` row 0, first two entries only) so "516 left out" explains itself without opening the file.

**Upload many files at once, and passwords that are never lost** (2026-12-02, Attitude Financial — 86 refused files):

- **Upload many files** (RTA File Imports → button; `components/rta/BulkUploadDialog.tsx`): drop any number of files (≤ 100); each is recognised by its
  NAME with `classifyMailback` — the same recogniser the mailbox uses, run in the browser — and a file it cannot place asks for its registrar and
  report type instead of being guessed. One password box, one per line (≤ 10), tried on every ZIP together with the saved and retired ones; with
  "Remember" ticked whichever typed password actually opens a file is kept (`typedPasswords` on the upload route and the worker job, `rememberTypedPassword`).
  Files are presigned-PUT a few ahead but POSTed to `/api/rta-imports/upload` **strictly in order**, and the order is `lib/rta/bulk-order.ts`: masters
  and holdings first (registers need their folios), then AUM / transactions / SIP register, and **oldest first within a kind** so the newest snapshot is
  processed last and wins. Progress is one `GET /api/rta-imports` every 5 s. Every guard of the single-file route still applies.
- A report code may carry one variant letter (`R9C`, `R2C`) when the REGISTRAR is read from a file name (`sourceFromFileName`): `…232184868R9C.csv`
  had a kind and no registrar.
- **Removing a password RETIRES it** (`camsRetired` / `kfintechRetired` in the encrypted `tenant_integrations` config, `lib/rta/mailback-config.ts`): out
  of the list, still tried — last — by `passwordsToTry` on every path (mailbox, upload, re-import, rescan), because a registrar's old schedule keeps
  sending with the password it was made with. A replace that drops one, or a full list pushing out its OLDEST, retires it too; a retired password
  saved again leaves the retired list. The only way one is erased is Settings → RTA Mailback → "Forget retired passwords" (`clearRetiredPasswords`).
  The list holds 25 (`MAX_PASSWORD_ENTRIES`) and a full list keeps the NEWEST: it used to cut the password just typed off the end, silently.
  Passwords removed BEFORE this shipped are gone — the store never kept them.
- **Try a list of passwords on all refused files** (banner on RTA File Imports → `TryPasswordsDialog`, `POST /api/rta-imports/try-passwords`): a person-started
  rescan (`runRejectedRescanJob` with `extraPasswords`, ahead of the background queue, up to 1,000 files newest-first) tries typed + saved + retired
  passwords on every refused file; each file that opens is re-queued; `keep` saves each typed password that opened something; the requester gets a bell
  notification (`rta.try_passwords`) with counts and never a password; the audit row holds the count only.

**A short line is not a lost line** (same day): `parseSipBook` used to drop, silently, any line with fewer cells than the header's
widest column — and the import still read "completed". A live SIP has empty cease-date / target / remarks cells, which a CSV
exporter that trims trailing empties cuts off, so live rows could vanish while cancelled ones (full length) stayed. Such a line is
now read with its missing cells empty (`SipBookParseStats`: lines, short, blank). The same `cols.length <= maxIdx` drop still
exists in the other parsers (folio master, holdings, feeds) — check them if AUM or clients fall short of a file.

**Where every rupee of a register went** (migration 0303, `rta_file_imports.sip_summary`, `lib/rta/sip-register-summary.ts`,
pure and tested): `processSipBook` tallies the registrar's LIVE registrations in monthly-equivalent rupees — in the book, under a
client the dashboards do not count, closed here, not placed (no folio / client), refused — and the SIP Book page's "Check against
the registrar" card shows, per registrar, "the register lists N live SIPs worth ₹X; M (₹Y) are in the book, K (₹Z) are not" with the
reason for each bucket, largest first. Filled by the NEXT import of a register (Re-import a kept one to see it).

### CAMS has no Status column — derived, and counted as "Stopped SIPs" (2026-11-24)

KFintech's register says Live / Terminated; CAMS WBR49 does not. `processSipBook` now hands CAMS's SIP end date
(`TO_DATE`) to `registrarSipState` when the row has no Status: a cease date in the past = stopped; no cease date but
the end date passed and no remarks = `completed` ("CAMS: SIP term ended …"); remarks still classify the reason.
Anything not active is excluded from the SIP book (`status = 'active'` only) and shown in the SIP Book page's
**Stopped SIPs** tile (stopped / rejected / completed / expired). Re-import the register to apply.

**Existing rows are corrected by migration 0288** (no re-import needed): active SIPs whose remarks hold the registrar's
terminal words become stopped / completed, active SIPs whose end date has passed become completed, and
`investors.active_sip_amount` is recomputed. Same rules as a fresh import.

**Stored SIPs are re-applied from the kept registers, automatically** (2026-11-24, Ahpal still read Rs 4.22 Cr after 0288:
a stored SIP carries no registrar status, so a SQL backfill only catches rows with a label or a past end date, and the
Re-import route used to refuse a COMPLETED import). Now `enqueueSipReapplyForAllFirms` (boot marker
`rta-reapply-sip-status-2026-11-24`, `workers/index.ts`) re-runs each firm's completed SIP registers that are still kept
(14 days, newest ten, oldest first) through `processSipBook`, and a completed SIP register shows Re-import (the route
accepts it). A register older than the keep window must be uploaded again.

### Why the SIP book differs from the client's figure — the check on the SIP Book page (2026-11-25, Akshar)

AUM comes from the folio master / holdings and the transaction feed; the SIP BOOK comes only from the registrar's SIP
registration report (CAMS WBR49 / R49, KFintech MFSD243 / 230 / 313) plus hand-booked SIPs. A firm can import every
AUM file and still have a stale book (too low: SIPs started since the last register; too high: SIPs stopped since), and
a register refused for its ZIP password changes nothing. `lib/metrics/sip-reconcile.ts` compares the book with the
registrar's own SIP debits in the feed (last 45 days) and the SIP Book page shows it to firm-wide viewers ("Check against
the registrar"): when each registrar's register was last imported, registers refused in 30 days, SIPs debited but not in
the book, active SIPs with no debit in 60 days. It explains; it never changes a SIP.

### Why the dashboard differs from the registrar's own totals — "What these imports built" (2026-11-25, Urmi)

The registrar said AUM ₹242.94 Cr, SIP book ₹73.06 L over 1,796 SIPs, 2,344 clients; the dashboard read ₹182.33 Cr, ₹62.82 L and "1,022 clients".
The three are different questions: the Owner Dashboard's **Clients** headline is clients HOLDING MONEY (AUM > 0) with "N client records"
beneath it, while the registrar counts every investor it has a folio for; headline AUM and the SIP book count LIVE clients only (`aliveClient`), so
a closed / exited / trashed / merged record takes its money and SIPs with it; AUM is the CRM's valuation (units × latest NAV, `aum-persist.ts`) of
the folios imported, and a folio with no value or a holdings file never imported is simply absent. An RTA import never closes a client.
`lib/metrics/book-breakdown.ts` (`loadBookBreakdown`, `bookBreakdownNotes` — pure, tested) splits clients / AUM / active-SIP amount by record
state, counts unvalued folios, stopped SIPs and PAN-less / shared-PAN records, and the RTA File Imports page shows it ("What these imports
built"). It explains; it never changes a record.

**A SIP register row is filed even when its folio is not imported yet** (2026-11-25, same firm): `processSipBook` used to skip every row
whose folio the CRM did not hold ("Folio … not found — import the folio master first"), so a fresh import with a missing or partial folio
master read a SIP book below the registrar's. Now a row whose PAN names a client is filed with `folio_id` NULL (the folio NUMBER is stored and
is what matching uses); only an ambiguous folio, or a row with neither folio nor PAN, is held back. The card also shows, per registrar, how many
rows of the latest register could not be placed and the first reason.

### Files that arrive by mail but never become an import (2026-11-25)

A firm asking for 14 reports (CAMS WBR9 / 4 / 49 / 2 / 22 / 2C / 9C, KFintech MFSD201 / 211 / 203 / 210 / 230 / 243 / 207)
saw only some on RTA File Imports. An attachment whose NAME carried no report code was dropped as "unrecognised" even when
the mail's subject named it, and that was visible only to AINA support (`rta_inbound_messages`). Now: a mail with ONE importable
attachment is also classified from its subject / body (`classifyMailbackFromText`, as download links already were); the skip
reason names the code it saw ("it says MFSD207"); and the mail log is on its own page, **Files received by mail**
(`/dashboard/rta-imports/received`, 2026-12-02, `lib/rta/received-mail.ts`): EVERY attachment or link the poller looked at, imported or
not (imported · already imported · report not recognised · could not be fetched · a mail with no file), filtered by registrar,
status and 7 / 14 / 30 / 90 days, 50 a page, with a short "how a file reaches the CRM" guide. The imports page keeps only a button
with the count of files not imported in the last 14 days — the long card was taken off it. A forwarding-confirmation mail is left out.
MFSD207 and MFSD210 are NOT read — their layout is unknown here; add them to `detectKind` once a sample is seen. The page's
recent list shows 100 imports, not 30. A refused ZIP from an OLD registrar schedule needs that schedule's password saved too
(several are allowed), or the old schedule cancelled.

### Why an upload "did not go through", and the SIP rejection report (2026-10-30)

Found for Ahpal, Attitude and Nimesh C Shah, the firms with the biggest files:

- **One worker, one file at a time, for every firm** (`rta.import`, concurrency 1,
  FIFO). A firm's upload waited in the same line as every other firm's and as the
  automatic mailbox imports, re-runs and rescans — and the upload dialog turned an
  8-minute wait into a red **"Upload failed"**. Now: background jobs carry
  `RTA_BACKGROUND_PRIORITY` (`workers/queues.ts`), so a person's upload or
  re-import goes ahead of them (BullMQ runs a job WITHOUT a priority before any
  prioritized one); the dialog says "uploaded and waiting its turn", never failed;
  the RTA File Imports page says how many jobs are in line (`lib/rta/queue-status.ts`).
- A ZIP none of the saved passwords opens is `rejected`, and the dialog used to
  call that "This file is already imported". It now shows the real reason.
- **A registrar lets a ZIP password be set on EACH request** (KFintech's "Self
  Extraction Password" on every report form), so one firm can hold files with
  several passwords — the same report type, hours apart, one imports and one is
  `rejected` (Shah Financial, 14 Nov 2026). Only passwords saved under Settings →
  Integrations → RTA Mailback are tried. A rejected row has a **key button**
  (`RtaImportsTable`): type that file's password once (masked,
  `promptDialog({ secret })`), and optionally keep it — `POST /api/rta-imports/[id]/reimport`
  `{ password, save }` tries it first, `appendMailbackPassword`s it when asked and
  rescans the firm's other rejected files. The audit row records only that a
  password was typed, never the password.
- **Review of "why do files keep being rejected"** (2026-11-14). Three causes, all
  fixed: (1) a password typed in the upload dialog opened the file and was then
  FORGOTTEN (it rode in the Redis job only), so every automatic file with that
  password was refused again — the dialog now has "Remember this password" (on by
  default): the worker (`rememberTypedPassword`) keeps it, encrypted, only when it
  actually opened the archive and was not already saved, then rescans the rejected
  files; (2) a refused file was shown only as a grey row, and the nightly alert
  fired only when a registrar had not imported for 3 days — a firm whose CAMS AUM
  file imported while its CAMS transaction file was refused was never told. Now
  `rta.password_rejected` (`feed-health.ts`) tells the owners the day any file is
  refused, again each day until fixed, and the RTA File Imports page shows a banner;
  (3) the cause (a password set per request) was not said anywhere — the RTA
  Mailback card and the banner now say it. Not fixable in code: the registrar's form
  asks for the password on every request.
- **A report link that answers with a WEB PAGE is searched once for the file** (2026-12-16, Ahpal: every large CAMS
  WBR49 / WBR2 mail carried one www.camsonline.com link and all read "link returned a web page, not a file").
  `fetchRtaDownload` (`lib/rta/mailback-download.ts`) now reads the page (300 KB cap) and follows ONE level of
  `findFileLinksInPage` — anchors, form actions, a meta refresh, a script's location / window.open — on the approved
  hosts only (same allowlist, redirect and size checks), and a refusal says what the page was (`describePage`: title
  and first words). The cause on Ahpal's page is NOT yet known: if their mails still fail, read that wording first
  (expired link, login, captcha) before changing the fetcher again. `tests/rta-mailback-download-page.test.ts`.
- **A refused ZIP now says what was tried and what the archive is** (2026-11-16): `rta.password_rejected`
  rows read "none of the N different passwords tried … [ZIP: AES-256, 1 file]" (`describeZip`,
  `lib/rta/unzip.ts`). N counts DIFFERENT passwords — a typed one equal to a saved one adds nothing, so
  "N = 1" after typing a password means the file wants one the CRM does not hold. The old message said
  "the only one saved" and hid that. zip.js reads AES-128/192/256 and ZipCrypto (plain and streamed);
  `tests/rta-unzip-describe.test.ts` pins it, so a file that still refuses is a password we do not have.
- **A firm's ZIP passwords are its own** (2026-11-17, `tests/mailback-passwords-per-firm.test.ts`): stored per tenant
  (`tenant_integrations`, provider `rta_mailback`, encrypted), and the mail poller, upload, re-import and the rejected-file
  rescan each load the passwords of the firm the file belongs to. There is no platform-wide or shared password. Within one
  firm a saved CAMS and KFintech password are both tried on either registrar's archive (`passwordsToTry`) — one firm's CAMS
  files opened only with the password saved under KFintech — but never across firms.
- **A ZIP password is kept exactly as typed** (2026-11-17, `lib/rta/password-variants.ts`, `tests/rta-password-variants.test.ts`).
  The upload dialog sent it untrimmed while Settings, the key button and "Remember this password" `.trim()`med it, so a password
  with a leading / trailing (or pasted non-breaking) space opened a MANUAL upload and was then saved without it — every
  automatic file was refused afterwards. Only line breaks are stripped now, and each password is tried as held, trimmed, with a
  space put back (for entries the old code already trimmed) and, if non-ASCII, as its UTF-8 bytes (ZipCrypto from a UTF-8 tool).
  The form that opened the archive is the one "Remember" keeps. Never `.trim()` a ZIP password.
- **zip.js refuses some ZipCrypto archives whatever the password** (2026-11-17, `lib/rta/zipcrypto.ts`,
  `tests/rta-zipcrypto-check-byte.test.ts`). It judges a ZipCrypto password from one byte of the encryption header and
  insists it is the CRC's high byte (the DOS time's when the entry has a data descriptor); writers disagree, so a correct
  password gave "Invalid password" and the file was filed as "rejected — another password". `extractRtaFileFromZip` now
  falls back for ZipCrypto entries: read the raw entry (`passThrough`), decrypt it ignoring that byte, and accept only if the
  unpacked data's CRC-32 matches the archive's — a wrong password cannot. AES is unaffected (its 2-byte check is exact).
- **Files refused by an older opener are retried on their own** (2026-11-17, `enqueueRescansForAllFirms`,
  `tests/rta-rescan-old-rejected.test.ts`). A rescan used to run only when someone SAVED a password, so a file refused before
  the opener was fixed stayed `rejected` for ever although the saved passwords open it now. The nightly `rta-rerun` (03:15 IST)
  now also queues one rescan per firm that has a password-refused ZIP from the last 60 days, and the worker does it once at
  boot after this fix (`scheduler_state` marker `rta-rescan-rejected-opener-2026-11-17`). Only archives that really open are
  re-queued; the rest stay `rejected` and counted. A new fix to how archives are opened needs the same one-off marker.
- **A refused ZIP can be downloaded and tried on the person's own computer** (2026-11-17, `GET /api/rta-imports/[id]/file`,
  the download icon on a rejected row; audited as `rta_import.file_downloaded`). It is the decisive test: the stored bytes
  open with their password in 7-Zip / WinZip → the CRM has a fault; they refuse there too → the archive was locked with another
  password. An AES archive's password check is exact (2 bytes of the key derivation), so "[ZIP: AES-256 AE-2, deflate]" +
  refused means the passwords tried are not the archive's byte for byte. The reason now names AE-1 / AE-2 and the real method.
- **Diagnose a refused ZIP from its bytes** (2026-11-17, `lib/rta/zip-diagnose.ts`, `scripts/diagnose-rta-zip.ts`,
  `tests/rta-zip-diagnose.test.ts`): `docker exec app-worker-1 npx tsx scripts/diagnose-rta-zip.ts --import <id> [--try 'pw']`
  (or `--file`). For AES it recomputes the archive's exact 2-byte password check for every candidate — the firm's saved ones and
  any typed — in the forms a writer may have used (as typed, trimmed, UPPER / lower, a space, UTF-8 / Latin-1 / UTF-16) and says
  which matches. No form matches → another password; one matches yet the importer refused → a CRM fault. Passwords are printed only
  as a length and a short hash.
- **"Why won't this open?" on the page** (2026-11-17, `POST /api/rta-imports/[id]/diagnose`, the stethoscope icon on a
  rejected row, `tests/rta-diagnose-route.test.ts`): the page-side twin of the diagnose script for people with no server shell.
  Type the password you believe is right; it names who supplied a match ("the password you typed now" / "saved password #N") and
  which form matched, or says no tested password fits. Read-only, audited as `rta_import.diagnosed`, never returns a password.
- **A password is also tried in the forms a registrar's web form may have turned it into** (2026-11-18,
  `labelledVariants`, `lib/rta/password-variants.ts`): upper / lower case, symbols dropped, inner spaces dropped, "+" read as a
  space, percent- / HTML-decoded and -encoded, and cut at 8 / 10 / 12 / 15 / 16 characters. Added after the stethoscope showed a
  KFintech AES archive that neither the saved nor the typed password fit in any plain form. An AES check is exact, so a form that
  is not the real one cannot pass; the diagnosis names the form that matched ("first 12 characters only").
- **A CAMS `.xls` can be an ENCRYPTED workbook** (2026-11-18, `lib/rta/office-decrypt.ts`, `tests/rta-encrypted-excel*.test.ts`).
  Rows `WebTrxns_H_ARN-…xls` read "49 data lines but none could be read — layout not recognised" with a line of �� : the
  file is an OLE container holding an encrypted Excel, SheetJS threw "File is password-protected", and `decodeRtaToText`
  swallowed it and read the bytes as text. Now: the worker recognises it (`isEncryptedOffice`), opens it with the firm's saved
  passwords (same list and forms as the ZIPs; officecrypto-tool reads Standard / Agile OOXML and xls RC4), and when none fits
  files it `rejected` with a password message. `decodeRtaToText` never again hands binary Office bytes on as text — it throws
  what the reader said. The rescan (nightly, after a password is saved, and once at boot) also re-queues such rows, never a
  genuine layout failure.
- **A completed import's file is kept 14 days and can be downloaded** (2026-11-18, `sweepKeptCompletedFiles`,
  `RTA_KEEP_COMPLETED_DAYS`, `tests/rta-kept-completed-files.test.ts`). It used to be deleted the moment the import
  completed, so a finished row had no download. Now every row with a stored file shows the download icon
  (`has_file`); the nightly rerun removes the object once every row using it is past the window and sets its
  `file_key` to '' (the column is NOT NULL). A file that lived inside a ZIP whose own NAME says SIP rejection /
  bounce is read as a SIP rejection report whatever the ZIP's name said (`isSipRejectionFileName`).
  A SIP row whose type text says rejection / dishonoured is a bounce even when the status column says processed
  (`statusWithTypeText`).
- **Taken from the vittmantra self-hosted copy** (2026-11-19, `docs/RTA_VITTMANTRA_REVIEW.md`, `tests/rta-vittmantra-port.test.ts`):
  a HAND-forwarded mail rewrites `From:` to the firm's own address, so the registrar is read from the quoted
  "Forwarded message" block (`sourceFromForwardedBody`, only the first 4000 characters, used to CLASSIFY — never a trust
  decision; routing is still by forward address, link fetches by allow-listed host). `sourceFromFileName` also knows
  R4 / R22 / R49 and "Systematic_Registration_Status". A CAMS demographics-only master (WBR9: FOLIOCHK, INV_NAME, no
  RUPEE_BAL / CLOS_BAL) now says "needs WBR4 with balance" instead of "unrecognised format" (`isCamsStaticOnlyFile`).
  Everything else in that copy (zip, password, link download, retry) is an OLDER version of what is here — do not port it back.
- **The eye on a saved ZIP password** (2026-11-19, `POST /api/integrations/rta-mailback/reveal`, `RevealedPassword` in
  `RtaMailbackCard.tsx`): Settings → Integrations → RTA Mailback shows each saved password on request, in quotes with its length,
  and says when it starts or ends with a space. Owner / `settings.users` only (saving needs only `transactions.execute`), audited as
  `rta_mailback.password_viewed` (label, never the text), `no-store`, hidden again after 30 s. The list endpoint still returns labels only.
  `scripts/check-mailback-passwords.ts` tells whether the WORKER can decrypt what the web app saved (a different `ENCRYPTION_KEY` makes
  `readPwRow` answer "no passwords" quietly — the automatic import then tries nothing while a typed password still works).
- **Several guesses at once** (2026-11-19): the stethoscope's box takes candidates separated by `|` (max 20, each kept exactly as typed, duplicates dropped) — for a registrar's default password that is a guess (ARN, PAN, an old password). Matches are named "typed password #K"; a lone one stays "the password you typed now". A password that itself contains `|` cannot be tested this way.
- **Which saved password opens a file** (2026-11-19): the stethoscope (`POST /api/rta-imports/[id]/diagnose`) now also shows on
  COMPLETED / partial rows that still hold their file (the 14-day keep), and names a match by its Settings label and registrar —
  `saved password "Cams" (under CAMS)` — not by position. Leave the box blank to test only the saved ones. A PDF inside a registrar
  file is named as a PDF (`decodeRtaToText`), not "layout not recognised".
- **KFintech subscription report codes** (2026-11-19, `tests/rta-kfintech-report-codes.test.ts`): the CRM imports MFSD307 (daily
  transactions), 310 (client-wise AUM), 311 (investor master), 313 (SIP registrations), 305 / 205 (brokerage) and, new, **314 (SIP
  Registration Rejection Report → `sip_rejection_report`)**. Its title contains "SIP Registration", which used to file it as the SIP
  register — rejected registrations would have been read as live SIPs; the rejection title is now matched first. 308 / 309 / 312 /
  315 / 316 / 331 / 339 / 345 / 352 have no importer and stay unclassified. MFSD314's column layout has not been seen on a real file:
  check the first one.
- **CAMS R9C — static details with balance, newer layout** (2026-11-20, `isCamsFile` / `parseCamsFile` in
  `lib/rta/cams.ts`, `tests/rta-cams-r9c-layout.test.ts`): `AMC_CODE, PRODUCT_CODE, FOLIOCHK, INV_NAME … PAN_PEKRN …
  FH_KYC … CLOS_BAL, RUPEE_BAL`, no `SCH_NAME`, dates "9/14/1982  12:00:00 AM" (MONTH first — an AM/PM clock marks
  that order; a bare slash date stays day-first). It was refused as "header did not match any known report" because
  the signature demanded `pan_no` + `sch_name`. With no scheme name the AMC name is sent blank, and the folio upsert
  never lets a name equal to the AMC code overwrite the folio's real fund-house name.
- **A refused CAMS ZIP names its request** (2026-11-20, `camsRequestFromNames` in `lib/rta/unzip.ts`): file names inside
  a ZIP are readable without the password, and CAMS names each file after its mailback request (`…_232184868R9C.csv` =
  Query Ref 232184868, R9). `describeZip` appends "CAMS request 232184868 (R9)" and the refusal says to find that Query Ref
  in CAMS → Auto Mailback Queue — the schedule set up with another password (Shah Financial had schedules from 2025 and 2026).
- **A SIP register's rows left out on purpose are not "skipped"** (2026-11-20, `lib/rta/sip-left-out.ts`, `processSipBook`,
  `tests/rta-sip-register-left-out.test.ts`). Shah Financial's CAMS R49 read all 15,484 rows yet showed "partial · 6,620 skip":
  1,777 STP / SWP / dividend-transfer registrations and 4,843 SIPs CAMS shows cancelled that were never in the book. Those (and
  ones already closed here) are now counted apart and explained in ONE note, `errors` row 0 (the detail page and upload dialog
  show row 0 as a note); `rows_skipped` is only a row the CRM could not place (no folio / scheme, folio not found, no client).
  The table and detail page show "left out" = total − imported − skipped − failed, for `monthly_sip_book` ONLY (a folio
  master counts folios against rows, so its gap means nothing).
- The worker's lock was BullMQ's default 30 s, which a long synchronous parse
  cannot renew; it is 5 minutes (`lockDuration`), so a big file is not judged
  stalled and run twice.
- **A bounced SIP in the transaction feed gets its SIP Rejections row** (2026-11-17, `lib/rta/sip-rejection-rows.ts`).
  Most firms receive no separate rejection report, only the transaction feed (type sip, status rejected / failed). The row
  was made only by the 07:30 scan, looking back two days by import time, so a new firm's history or a missed day never
  reached the page. It now also runs after every RTA import and looks back 90 days; idempotent (same transaction, or same
  client / date / amount from the report, never twice), and a bounce older than three days is stamped escalated so catching
  up sends no "overdue" alerts.
- **An empty SIP Rejections page says why** (2026-11-18, Ahpal / `sip-rejections/page.tsx`): from the transaction feed imported in
  the last 90 days it reports no SIP at all, SIPs with none marked rejected / failed (the registrar sends bounces only in its own
  SIP rejection report then), or bounces for a folio whose client is missing. The feed's status text is read wide
  (`normaliseFeedStatus`: REJ…, "dishonoured", "unsuccessful", "payment failed"); an unknown word on a posted row is still processed.
- **The SIP Rejections page never falls over on one read** (2026-11-20, Shah Financial: "Something went wrong" with only a
  reference). Its four reads (list, columns added, summary, by RM) and the empty-page note each run in their own SAVEPOINT
  (`safely` in `sip-rejections/page.tsx`); one that fails is listed in a "Part of this page could not be loaded" panel with
  the database's own reason (drizzle's `cause`, not "Failed query: <sql>") and logged with the tenant, the rest still
  renders. The empty-page note counts only `type = 'sip'` rows: a firm onboarded in the last 90 days has its WHOLE ledger
  "imported in the last 90 days".
- **SIP rejection report** (`processSipRejectionReport`): clients are found with
  the transaction feed's own index (`buildInvestorIndex`: folio with case / spaces
  / slashes ignored, the row's AMC picks between clients holding the same number),
  not by exact folio text — a report with no PAN matched nothing and every row was
  skipped "not in client master". A re-upload of rows already in the CRM is not a
  skip (it read "failed"); a row whose date cannot be read is skipped with the
  reason, never dated today (the date is part of its identity, so a rerun the next
  day inserted it again). Rows waiting for a client are placed by the re-run that
  follows every master import.

## The public website and SEO

The marketing site is `/` (`src/app/page.tsx`), `/solutions` + `/solutions/[slug]`
(one page per search phrase MFDs use — content in `src/lib/landing/solutions.ts`),
`/blog` + `/blog/[slug]` (`src/lib/landing/blog.ts`), the homepage FAQ
(`src/lib/landing/faqs.ts`) and KAIZEN (`/knowledge-base`). Header, footer and
contact details are shared (`components/landing/SiteChrome.tsx`,
`lib/landing/links.ts` `CONTACT`); structured data comes from
`lib/landing/jsonld.ts`, so every page describes the company the same way.

- **A new public page needs a middleware entry** (`PUBLIC_PATHS` /
  `PUBLIC_PATH_PREFIXES`), or crawlers and visitors are sent to `/login` — the
  generated `/opengraph-image` was, which broke every link preview.
- Add new solution pages / articles to their data file; the sitemap
  (`src/app/sitemap.ts`) picks them up. Keep every claim true of the product.
- Self-serve sign-up is closed: CTAs book a demo (`DEMO_URL`), never `/signup`.
- The site palette is fixed (`site-*` colours in `tailwind.config.ts`, the logo's
  crimson and teal) and must not follow a tenant's `--primary`. Headings are
  `font-brand` (Plus Jakarta Sans, `lib/landing/font.ts`; weight in globals.css),
  body text Inter.
- The Vartify WhatsApp chat button (`components/landing/WhatsAppWidget.tsx`)
  loads on the website pages only, never inside the CRM.

## Required WhatsApp templates — made and sent to Meta on connect

When a firm saves its Vartify key (Settings → Integrations, owner), the CRM
creates the **required template set** and sends every one to Meta for approval
(2026-10-26). Catalogue `lib/templates/whatsapp-catalogue.ts` (pure data:
UTILITY — SIP registered / rejected / debit reminder, mandate expiry, KYC,
risk-profile link, meetings, documents, service request, premium; MARKETING —
birthday, festival, start-a-SIP, review, tax-saving, insurance check, referral,
check-in, investor session). Provisioning `lib/templates/whatsapp-provision.ts`.

- **Creation is idempotent per firm**: key `wa_*`, (tenant, key, whatsapp,
  en-IN); a submission is *claimed* with one UPDATE (`external_status`
  SUBMITTING) so the connect call, the button and the worker can never send the
  same template twice; a name Vartify already has counts as sent.
- **Where it runs**: the connect POST fires it after the response
  (`POST /api/settings/integrations/vartify`); `…/vartify/templates` GET lists
  each template's state, POST (owner) creates what is missing and re-sends
  what failed. The 15-minute `vartify-template-sync` worker only RE-SENDS
  existing drafts that failed (after 6 h) — it never creates, so an archived
  template is not brought back.
- **Status is the existing one**: `templates.status` draft → pending_approval →
  approved | rejected; the version's `external_status` PENDING / FAILED and
  `rejection_reason` (Meta's, or the send error). The worker now also writes
  Meta's verdict onto the version (`approved_external` / `rejected`).
- **Rules every body follows** (pinned by `tests/whatsapp-catalogue.test.ts`,
  which also runs the compliance gate): no variable first, last or touching
  another; variables declared in order of first use (a send fills Meta's
  positional {{1}}… from that list); a real `example` for each; marketing
  carries the AMFI market-risk line and "Reply STOP to opt out"; no returns.
- **Variables are the CRM's own merge fields** (`investor.first_name`,
  `investor.rm_name`, `transaction.*`, `link.risk_profile`) plus
  `firm_sign_off` — "Legal name (ARN-123456)" from `lib/comms/firm-sign-off.ts`,
  which the pipeline now also fills as `arn_no` / `arn_name` (the recipes
  referenced them but nothing set them). Anything else (`meeting_date`,
  `document_name`…) is passed by the workflow or the compose form.
- **"Fetch from WhatsApp" keeps our variables**: a version whose body has
  `autoProvisioned` takes Meta's status from an import but keeps its named
  variables (`whatsapp-template-import.ts`).
- To add a template: append to `WHATSAPP_TEMPLATES`; firms get it from the
  panel's "Send the rest to Meta" button (existing firms are not auto-backfilled).

## Knowledge Base — the public help centre

`/knowledge-base` (2026-10-29, migration 0247) is a help centre in the shape of
a Freshdesk solutions site: **Category → Folder → Article**, for signed-in users
of a firm with an active / trial subscription only (2026-10-30, `lib/kb/access.ts`,
checked in `knowledge-base/layout.tsx` and the image route): anyone else — anonymous,
lapsed, expired — gets a 404, not a login redirect. Platform staff pass. Middleware
keeps the paths public only so the 404 can render; the KB is out of the sitemap and
the public site's links. The static `/kb/*.jpg` files stay unauthenticated. Its ONLY door is the dashboard's "?" menu (`HelpMenu`: Knowledge Base + Take a tour, 2026-10-30) — no public-site link, sitemap entry or footer link; Help & glossary and What's new were taken off that menu (their pages remain). The super admin runs it at `/super-admin/kb-articles` (articles) and
`/super-admin/kb-articles/structure` (categories and folders); APIs under
`/api/super-admin/kb-articles` and `/api/super-admin/kb-structure`.

- **Tables** (platform-level, no tenant_id, no RLS): `kb_categories`,
  `kb_folders`, and `kb_articles.folder_id`. The old KAIZEN stories were moved
  into a "KAIZEN › KAIZEN stories" folder by the migration. Deleting a
  category or folder never deletes articles — they become unfiled.
- **Routes**: `/knowledge-base` (home, search box, category cards),
  `/category/[slug]`, `/folder/[slug]`, `/search?q=`, and the article at
  `/knowledge-base/[slug]`. `category`, `folder` and `search` are static
  segments, so an article slug may not be one of them (`KB_RESERVED_SLUGS`).
  An empty folder or category, and anything unpublished, is not listed; an
  unfiled article is reachable by search or its own link.
- **Screenshots sit where the author puts them.** The article body is the
  Markdown subset in `components/kb/KbMarkdown.tsx`; `![caption](shot:N)` draws
  the article's Nth uploaded screenshot (1-based) via `/api/kb/image/<id>?i=N-1`.
  Uploading in the editor inserts that line at the cursor. A screenshot not
  placed in the text is shown after it. Removing one in the editor renumbers
  the later `shot:` references.
- **New content = rows, not code.** Pages are `revalidate = 60`; saves also call
  `revalidatePath("/knowledge-base", "layout")`.
- **The pages use the new landing theme** (2026-10-29): `app/knowledge-base/layout.tsx` wraps every KB route in
  the landing navbar / footer (`KbNav`, `KbFooter`) with the scoped styles in `kb.css` (`.kb-site`), never the
  old `PublicShell`. The home has two tabs — **Knowledge Base** (default: guide cards with a screenshot
  thumbnail, title and description by category → folder) and **KAIZEN** (`?tab=kaizen`).
- **Shipped guides** (`lib/kb/guides/*.ts`, aggregated in `lib/kb/starter-guides.ts`): one PUBLISHED guide per
  module (63), written from the live screens, each with 2–4 highlighted screenshots. Screenshots are JPEG files in
  `public/kb/<name>.jpg`, stored on the article as `storageKey: "/kb/<name>.jpg"` (the image route redirects
  a key starting with `/`); admin-uploaded ones still go through `/api/kb/image/<id>`. They ship by migration
  **0248** (generated: `npx tsx scripts/gen-kb-guides-migration.ts > drizzle/migrations/0248_kb_starter_guides.sql`)
  and by "Add module guides" on `/super-admin/kb-articles` (`lib/kb/install-starter.ts`). Neither overwrites a
  guide an admin edited. Migration 0253 re-shipped them with highlighted screenshots (numbered red boxes and labels on the controls, plus a
  "find it in the menu" shot per module). A shipped guide is updated by a later migration only while nobody has edited
  it (`updated_at = created_at`). To add or change a shipped guide: edit its data file, add the JPEG, regenerate with
  `scripts/gen-kb-guides-migration.ts` into a NEW migration number (migrations are append-only) — or just edit it in the admin.
  Name the changed slugs (`… gen-kb-guides-migration.ts guide-a guide-b`) to ship only those, as UPDATEs of unedited
  guides that create nothing (migration 0306, the insurance guides — their screenshots still show the single
  Insurance menu from before the Life / General split).
  `tests/kb-help-centre.test.ts` checks every shot is placed, its file exists and internal links resolve.
- The sidebar ("Articles in this folder", "You may like to read") comes from
  `loadArticleContext` in `lib/kb/help.ts`; the landing header and footer link
  to `/knowledge-base`.

## The Brokerage card — where its figure comes from

The Owner Dashboard's Brokerage card (`getBrokerage`, `lib/metrics/practice.ts`)
adds `commission_rows.brokerage_amount` by statement month (the month a
statement's period ends) — the Monthly Brokerage Statements uploaded as RTA
files (`processBrokerageStatement`, `lib/rta/process.ts`). It is the registrar's
GROSS brokerage, before TDS / GST, firm-wide. Three things made it wrong
(2026-10-30, Nimesh C Shah):

- **Money was read with `parseFloat`**: "12,345.67" became 12 and a clawback
  "(500.00)" / "500.00-" became +500. Use `parseAmount` (`lib/rta/parsers.ts`).
- **The statement's own "Total" line was stored as a fund house** and counted the
  month twice; the parser now skips it and `getBrokerage` ignores such rows
  already stored.
- **Lines sharing a key (AMC, scheme, folio, period, type) kept only the first**
  (`ON CONFLICT DO NOTHING`) while counting the rest imported. They are now added
  together, and a re-import REPLACES the stored amounts (same file twice = same
  total; a corrected statement wins).
- A header whose brokerage column is not recognised now FAILS the import instead
  of storing ₹0 for every line.

Rows stored before this are fixed by re-importing the statement
(RTA Imports → the file → Re-import).

## Calculators — figures pinned to MasterStroke's case studies

Every MasterStroke calculator (masterstrokeonline.com/calculators/all, 53 in
2026-11) has an equivalent here whose numbers equal their published case study
to the rupee: `tests/ms-calc-{a1,a2,b,c,d}.test.ts` pin every case figure. We
match the CALCULATION — inputs, options, outputs — never their wording, layout
or report design.

- **Effective monthly rate everywhere** (`(1+r)^(1/12)−1`, `sip360.ts`), but the
  TIMING differs by calculator and is deliberate: SIPs at month START (most),
  the Goal Planner's SIP at month END, SWP withdrawals at month END rising
  monthly with inflation (`swp-target.ts`, SWP End Period), STP transfers at
  month END (`stp-comprehensive.ts`: appreciation sweep, fixed ₹, fixed % of
  initial — a fixed transfer is SKIPPED when the debt fund holds less than one),
  Retirement Need Based at month START. Do not "harmonise" them: each one is what
  reproduces its case study.
- **Ready reckoners** show rates as rows and years as columns, in ₹ lakh to 2
  decimals (SIP-needed in rupees); the SIP + Step-Up reckoner rounds to ₹1,000.
- The old inline Quick SIP / Goal / Delay / STP / SWP / Retirement calculators
  (nominal r/12) are gone; their tab keys now open the new calculators so saved
  scenarios keep working.
- What no case study shows (e.g. SWP End Period's % and inflation modes, 54EC
  with indexation, #51's deferred annuity) follows the standard formula and is
  marked as such in the module header. Capital-gains cess is a toggle, OFF by
  default as theirs.
- A new effective-rate module must be added to the EFFECTIVE list in
  `scripts/check-math-imports.mjs`.

## Goal Gap — SIP increase vs step-up (2026-12-11)

Calculators → Goals & Planning → **Goal Gap: SIP Increase vs Step-up** (`GoalGapCalculator`, math `lib/calculators/goal-gap.ts`,
`tests/goal-gap.test.ts`). For a client with a portfolio AND a running SIP: the flat SIP that reaches the goal with the portfolio
growing on its own (and the increase over today's SIP), the step-up % needed when the client keeps starting from today's SIP
(rounded UP to a whole %, so it never falls short), the starting SIP for a step-up % the advisor picks, the time each plan takes
(month by month, up to 60 years), a comparison table, year-wise projections and a what-if-the-return-differs table. Same convention
as the SIP suite (effective monthly rate, SIP at month start, step-up at year start, whole years); the screen always says the return
is an assumption, not a promise. It is in the EFFECTIVE list of `scripts/check-math-imports.mjs`.

## Fund Research — returns of real schemes (2026-11)

The "Fund Research" calculators (SIP / lumpsum / STP / STP profit-transfer /
SWP return of a scheme, rolling returns, point-to-point comparison,
calendar-year and monthly returns) run on the scheme's full NAV history from
mfapi.in through `GET /api/mf/schemes/[schemeCode]/nav` (session required, no
tenant data, cached 6 h in memory). Math is pure, in `src/lib/fund-research/`:

- A purchase, SIP instalment, STP leg or SWP withdrawal on a date with no NAV
  uses the NEXT available NAV; "value as on" a date uses the latest NAV on or
  before it. Instalments before launch are skipped. Units are not rounded; no
  stamp duty, exit load or tax is deducted. CAGR only for periods of a year or more.
- No benchmark index data exists here, so there is no alpha / beta and no
  "vs benchmark / vs category" rolling return — say so rather than estimate.

## AUM pricing, online purchase and firm onboarding (2026-11-18)

The owner's pricing decision, built on the existing Razorpay billing — not a
parallel system. Migrations 0265 (billing), 0266 (onboarding + legal), 0267
(invoices kept on purge) and 0268 (first-purchase commitment).

- **One price module**: `lib/billing/aum-pricing.ts` (pure, paise). Maintenance
  by AUM (≤500 Cr ₹20k · ≤1,000 Cr ₹35k · above ₹40k a month) + ₹15,000 per
  user a year; monthly / half-yearly (8% off) / yearly (15% off) — a first
  purchase is the 6-month commitment or yearly (below); 18% GST; GST
  and totals rounded half-up to the rupee; the late pro-rata charge. Every
  number is a default a platform admin can override (Aina Admin → Pricing &
  billing, `platform_settings.aum_pricing`, `lib/billing/pricing-settings.ts`).
  The server always recomputes; never take a price from the browser.
- **Buying**: `/pricing` (public) → `POST /api/public/pricing/quote` (saved in
  platform-level `pricing_quotes`, claim token, rate limit + honeypot) →
  `POST /api/public/pricing/signup` (the one firm-creation path,
  `lib/onboarding/create-firm.ts`) → Razorpay Checkout →
  `POST /api/billing/verify` (signature) → `recordCheckoutPayment`. One Razorpay
  subscription per checkout (`lib/billing/checkout.ts`): plan = cycle total incl.
  GST, `start_at` = end of the period bought, the period itself (and any late
  charge) as upfront add-ons. Verify and the webhook are both idempotent per
  payment id (one invoice, one email).
- **First purchase = 6-month commitment** (the owner's rule, migration 0268).
  A firm that has never paid (`isFirstPurchase`: not active / in grace, no
  `last_payment_at`, no tax invoice — `lib/billing/first-purchase.ts`, read
  from the DB) may buy only `commitment` (6 × the monthly base, no discount,
  + GST; 300 Cr + 5 users = ₹1,57,500 + ₹28,350 = ₹1,85,850) or yearly
  (`cyclesOffered`). Sign-up, checkout and change refuse anything else
  server-side; existing firms see the three standard cycles as before. The
  commitment is its own cycle key everywhere (billing_cycle, quotes, invoice
  line "CRM subscription — 6-month commitment", admin Quotes list; label via
  `cycleLabel(cycle, months)`). Its checkout's Razorpay plan is the MONTHLY
  plan that follows (`razorpay_plan_paise`), the commitment the upfront
  add-on. Seven days before it ends the renewal review sends the owner a
  "choose how to continue" notice (in-app `billing.commitment_ending` +
  email); their choice is `scheduled_change` (Billing's three cards), and with
  none the firm continues monthly (`renewalCycleOf`). The plan is switched only
  when the amount or period differs, through the existing cycle-end path and
  its re-authorise fallback; a debit that matches no decision after a
  commitment is recorded as monthly. Admin-overridable: commitment months (6),
  discount (0%), "first purchase requires the commitment" (on). Grace and
  late rules are unchanged (monthly base).
- **Access** for `pricing_model = 'aum'` follows the paid-through date
  (`lib/billing/renewal.ts`): 7 days' grace with full access and a banner,
  then Billing + Support only; paying late adds the grace days pro-rata and
  starts the cycle that day. A failed / cancelled mandate only changes
  `mandate_status`. Seats bought (`seats_override`) are the user limit.
- **A user allowance without a price change** (`subscriptions.user_limit_override`, migration 0302): the user limit is the
  higher of it and seats bought / the package (`userLimit()`, `lib/billing/user-limit.ts`). Prices, invoices and renewals
  never read it. Set by migration (We Care Freedom Wealth, ARN-249212: 70); there is no admin screen for it yet.
- **Renewal re-pricing** (`lib/billing/renewal-review.ts`, worker daily 03:20):
  7 days before each renewal, the tier from the CRM's AUM (nightly firm
  snapshot → live metric → declared, said so), once per firm per renewal date,
  applied from the NEXT cycle only (`next_cycle`; Razorpay plan switched at
  cycle end, or the owner re-authorises).
- **Tax invoices** (`lib/billing/invoice*.ts`): one immutable row per payment,
  `AINA/<FY>/<seq>` gap-free under the counter's row lock, CGST + SGST in
  Gujarat else IGST. **Not emailed** since 2026-12-24 (the owner's request):
  nothing calls `deliverInvoiceEmail` / `retryInvoiceEmails`, and unsent rows
  stay `pending` (switching it back on would send that backlog). The billing
  receipt page IS the tax invoice. Supplier details in
  `lib/legal/company.ts` (GST REG-06); the LLPIN is still to be supplied.
- **Onboarding**: a firm that bought online (`tenants.onboarding_required`) is
  sent to `/onboarding/setup` until it finishes — firm details, logo, Terms,
  NDA signed with an emailed one-time code — then `onboarded_at`, a platform
  notice and one welcome email (`lib/onboarding/welcome.ts`). Terms / NDA are
  versioned in `legal_documents` (published = frozen); acceptances are
  immutable and quote the text's SHA-256. A newer version is accepted at the
  next sign-in by firms that accepted an earlier one.
- A firm purge (`platform_purge_tenant`, redefined in 0266) names the firm in
  `app.purging_tenant` so its immutable invoices and acceptances go with it.

## Visitor Register — one firm's module (2026-11-26, Akshar Invest)

Work → **Visitor Register** (`/dashboard/visitors`): who visited the office — Visitor Name, Email, Mobile
Number, Company Name, Visit Date, Entry / Exit Time, Purpose of Visit, Meeting with (a team member), Remarks.
Table `visitor_entries` (migration 0293). Code `lib/visitors/` (`entry.ts` pure rules · `access.ts` · `page.ts` ·
`service.ts`), API `/api/visitors` and `/api/visitors/[id]`, screens in `components/visitors/`.

- **The firm switch `visitorRegister`** (`config/feature-flags.ts`, group Office, Aina Admin → the firm → Access)
  is the only gate: off for everyone except Akshar Invest, switched on by migration 0293 (matched by ARN-110756).
  Off, the menu item is not drawn, every API answers 404 before any read, and
  every page calls `requireVisitorPage()` itself (a layout check would not stop a page loading). Never a tenant id.
- **Not in the nav-access catalog** (`config/nav-access.ts`) or `SIDEBAR_REGISTRY`, on purpose: a saved sidebar
  list would hide it from the firm's own users, and every other firm's access editors would show it.
- **No capability of its own** (same reason): the whole team may read; add / edit / delete need
  `task.edit.all` or `task.edit.assigned`, so a read-only Viewer cannot write.
- **List**: search and the Filters button (`CompactFilterBar`): Visit Date from–to, Purpose of Visit
  (contains) and Meeting with (several; includes a colleague who has left if a visit names them). Edit and
  Delete sit on each row and on the visit's page.
- **Import** (`/dashboard/visitors/import`, whoever may add a visit): the shared sheet import (`lib/imports/sheet`,
  spec `specs/visitors.ts`) with an Excel AND a CSV sample (`buildSampleCsv`). A CSV has one sheet, so a row still
  named "Sample Visitor 1 / 2" is refused. Rows obey the form's rules.
- **Export** (the shared engine, `lib/export/modules/visitors.ts`; "Export data" permission): the list's search and
  filters, with the import's headings, so a file imports again. A module behind a firm switch sets `enabled` — the
  export APIs then treat it as unknown for every other firm.
- Only the name and visit date are required. Exit time may not be before entry time. "Meeting with" must be an
  active team member when chosen; an old visit keeps a colleague who has since left. Delete is soft
  (`deleted_at`, no restore screen); every write is audited (name and date only).

---

## Couriers — one firm's module (2026-11-27, Akshar Invest)

Work → **Couriers** (`/dashboard/couriers`): incoming and outgoing couriers. Table `courier_entries` (migration
0294). Code `lib/couriers/` (`entry.ts` pure fields, picklists and rules · `access.ts` · `page.ts` · `service.ts`),
API `/api/couriers` and `/api/couriers/[id]`, screens in `components/couriers/`. Built like the Visitor Register,
and the same rules apply to **the firm switch** (`courierRegister`, group Office; on for ARN-110756 by migration 0294;
off = no menu item, every API 404, every page calls `requireCourierPage()` itself), to **access** (no nav-access
entry and no capability of its own: the team reads, `task.edit.*` writes, `data.export` exports) and to delete (soft).

- **Fields**: Courier Type (Inward / Outward), Company, Tracking Number, Courier Date, Status, Category (Other asks for
  a typed name), Description, Remarks; Inward adds the sender's name, company, mobile, email, address and Received Date;
  Outward the recipient's, plus Dispatch Date, Courier Charges, Payment Mode and Delivered Date. Only type, date and
  status are required.
- **Status depends on the type** — Inward: In Transit, Received, Handed Over, Returned; Outward: Pending, Dispatched,
  In Transit, Delivered, Returned, Lost. Add a value in `entry.ts`; the form, filters, import and export follow.
- **A courier never holds the other type's details**: `CourierBody` drops them (changing the type on edit removes what
  was entered, and the form says so). An edit is merged into the courier and checked as a whole (the rules run across
  fields). Delivered Date may not be before Dispatch Date.
- **List**: search and the Filters button — Courier Type, Status, Category, Courier Date from–to, Courier Company.
- **Import** (`/dashboard/couriers/import`): Excel and CSV samples; a row that fills the other type's columns is REFUSED,
  not trimmed; rows with the sample tracking numbers (SAMPLE-INWARD-1 / SAMPLE-OUTWARD-2) are refused. Importing a file
  twice adds the couriers twice.
- **Export** (`lib/export/modules/couriers.ts`): the list's search and filters, the import's headings and words.

---

## Daily Activities — one firm's module (2026-12-17, Khushi Wealth)

Work → **Daily Activities** (`/dashboard/daily-activities`): a team member's day — Team Member (user lookup), Date and
**Tasks done**, one line per task with a status (Completed · In Progress · Pending). Table `daily_activities` (migration
0371, the lines in `tasks` jsonb). Code `lib/daily-activities/`, API `/api/daily-activities`, screens in
`components/daily-activities/`. Built like the Visitor Register: **the firm switch** `dailyActivities` (group Office; on
for ARN-195636 by migration 0371; off = no menu item, every API 404, every page calls `requireDailyActivityPage()`
itself), no nav-access entry and no capability of its own, soft delete, audited writes.

- **Who sees whose days**: `task.view.all` (owner always) sees and records everyone's; anyone else only their own — the
  service cuts every read and write to it (`ActivityViewer`). Writing needs `task.edit.*`.
- The list shows an entry's first two tasks and "+N more"; a click on the row opens the entry, which shows them all.
- A person may have more than one entry for a date. No import, export or mobile screen.
- It is not the removed Daily Job Tracker (`daily_trackers`), which stays removed.

---

## Desktop alerts — pop-up and sound for every notification (2026-11-20)

`lib/notifications/desktop-alerts.ts` + `NotificationBell` + `DesktopAlertsPrompt`.
While the CRM is open in any tab (in front, behind, minimised) every new
notification pops a Chrome notification and plays a synthesised chime.

- **No service worker, no Web Push.** The bell polls (30 s in front, 60 s
  behind — it used to stop when hidden) and turns new rows into alerts.
  `public/sw.js` stays the kill-switch. Alerts with the CRM CLOSED would need
  real Web Push (VAPID keys, subscriptions table, a worker) — not built.
- Chrome's permission is asked only from a click (the "Turn on notifications"
  card, or "Turn on pop-ups" in the bell panel): asking on load gets a site
  demoted to Chrome's quiet prompt. Blocked → the panel says how to unblock.
- Per device (localStorage): pop-ups on/off, sound on/off, the seen list.
  Each notification alerts once per device; several tabs coordinate with the
  Web Locks API; what existed on the first load never alerts. More than three
  at once → one summary pop-up. Without permission the in-app toast is the
  pop-up. Clicking a pop-up opens its link and marks it read.

## Plan Fit Meeting (Aina Admin)

`/super-admin/plan-fit` — the questionnaire Aina's own team uses with MFD firms
(DIY plan vs Aina Growth Partner). One self-contained HTML page,
`src/app/super-admin/plan-fit/plan-fit.html`, served whole by the route handler
beside it (not a React page; the menu opens it with a full page load). Meetings
save through `PUT /api/super-admin/plan-fit/meetings/[id]` (validated in
`lib/plan-fit/meeting.ts`) into `plan_fit_meetings` (migration 0336): platform
data with no `tenant_id`, whose RLS policy admits only a `withPlatformAdmin`
transaction. Permission: `platform.sales.meetings`. The same page opens with no
login at `/plan-fit` (the firm's request, 2026-12-10): there it starts in the
Firm view and saves only in that browser — never give the open link a server
endpoint, the meetings hold firms' names and phone numbers. It also runs as a
claude.ai artifact (it then uses the artifact's own database), so keep both
paths working when editing it. Its jsPDF script is pinned with an integrity
hash — change the version and the hash together.

## Zoho write-back (a firm moving off Zoho)

`lib/integrations/zoho/writeback/` (migration 0337, 2026-12-10) copies every
entry a person makes in Aina to the SAME record in the firm's own Zoho modules,
so nothing is keyed twice during the changeover. Written for We Care Freedom
Wealth's Zoho field names; it needs the `zohoWriteBack` feature flag AND the
switch on Settings → Integrations → Zoho. A flagged firm never runs the generic
push (`sync.ts`), which would double every client.

- **Which record**: the saved link, else the Zoho id the import left, else a
  lookup. Made in Aina after the switch-on (`since`) → created, after a PAN /
  mobile-and-name check; older and not found → "Not sent", with the reason.
- **Only what a person did** and only what differs: Zoho is read first, blanks
  are never sent, nothing is ever deleted in Zoho. Registrar imports, nightly
  jobs and automatic reminder tasks are not sent. A client an entry needs and
  Zoho lacks is created first (`ensureParties`).
- **Only the fields that person changed.** The first tick after the switch-on
  remembers what Aina held on every imported record (`takeBaseline`, links with
  `entity_type` `base_<module>`), and each send refreshes it. A field Aina
  already held differently (an imported meeting's venue, a family address) is
  never pushed because something else on the record was edited. Before the
  switch-on there is no memory, so the preview shows every difference.
- **A task's Request For** is the firm's word for the request chosen in Aina
  (`requestFor`: SIP, Equity / Liquid Purchase, Nominee Update …). It is left
  blank where Aina does not ask which it is (an e-mandate on NSE or MFU).
- **SIP rejections**: the firm leaves the status blank until the purchase is
  done, so only "Purchase done" is written. A registrar import's rejection (it
  carries a `dedup_key`) stays in Aina. A **call** is looked up by client and
  time first: Zoho's phone app logs calls by itself.
- **Subforms** (`mergeSubform`): the list read never returns their rows (use
  `getFullRecord`), a row left out is KEPT, `_delete: null` removes one, and
  `[]` deletes them all — never send it.
- Writes carry `trigger: []` so Zoho's own automations stay quiet. If Zoho does
  not answer, the tick stops without moving a cursor or marking anything failed.
- Tested against a fake Zoho in `tests/zoho-writeback.test.ts` (DB-backed).

### AUM between two registrar statements (flag `statementRollForward`)

CAMS's daily file restates every balance it touches; KFintech's carries none,
so KFintech holdings stand still between two MFSD203 statements. With the flag
(Investment Options, 2026-12-11, migration 0342) each leg keeps `snapshotDate` —
the statement row's own "Transaction Date", the last transaction its balance
includes — and `computeInvestorValuation` adds the ledger after it. A folio the
statement does not value counts its own history when it is newer than the
statement, and stays closed otherwise. `persistBatch` writes the same value to
the folio. Firms without dated legs are valued exactly as before.

- **`opening_balance`** (flag `openingBalances`) is the type Reconciliation's
  "Sync to CRM" posts: what was already held. It is never a movement after a
  statement, never new business, and the Transactions list leaves it out unless
  asked. Without the flag the sync still posts a "purchase".
- **`rtaNameInKey`**: a row with no PAN is keyed on contact AND name, because a
  family shares one mobile and email, and is matched first to the PAN client of
  that name and contact (`panClientByNameAndContact`). Keyed on the contact
  alone, one statement filed about 2,400 of Investment Options' folios on a twin
  or a relative; `scripts/io-refile-folios.ts` moves them back from a reviewed list.

## The assistant prepares work — the user approves

Aina Copilot (`src/lib/ai/assistant/`) can PREPARE a task, a task for each
client in a list (up to 50), or a review meeting (2026-12-16, migration 0358).
It never creates anything itself.

- **A proposal is an `ai_actions` row** (raw SQL, not in the Drizzle schema),
  shown in the chat as an `aina-action` fence that `Markdown.tsx` renders as
  `AiActionCard`. Both the local engine (`proposeFromText`, matcher "action")
  and the LLM (`propose_*` tools in `actions.ts`) push drafts onto
  `ctx.proposals`; the chat route stores them with the message.
- **Approval runs the CRM's own create routes as the user** —
  `POST /api/ai/actions/[id]` calls the `POST` of `/api/tasks` and
  `/api/review-meetings` (`execute.ts`), so every permission, scope check,
  notification and audit those routes have applies. Never write a task or
  meeting row from the assistant directly.
- **Approval can only narrow.** The client must be the proposed one or one of
  its candidates; a bulk list can only lose clients. Each bulk task carries an
  idempotency key per (action, client), and a row is claimed before it runs,
  so a double click never creates twice. A meeting that clashes with the RM's
  calendar comes back as a "Book anyway" button.
- Dates and times are India local (`action-parse.ts`, pure and tested):
  "kal 4 baje", "next Friday", "20 Dec", "parso subah".

## The RTA File Imports page — three tabs

`/dashboard/rta-imports` (2026-12-18, modelled on the firm's old back
office): `?tab=upload` · `history` · `help`.

- **Upload** picks the registrar's REPORT CODE ("CAMS Transaction file
  (WBR2)"), not a registrar and a kind: `lib/rta/report-codes.ts` maps each code
  to source + kind and also drives the Help tab. Both the picker and the Upload
  dialog upload through `components/rta/upload-file.ts` — never a second copy.
- **History** filters by registrar, file type, a date range (mail time, else
  upload time, India date) and search, paged (`lib/rta/import-history.ts`).
  Its mail columns come from `rta_file_imports.mail_received_at`, `mail_from`,
  `mail_reference`, `arn` (migration 0387), written by the inbox poller from
  the mail (`lib/rta/mail-details.ts`). A hand upload leaves them null and
  shows "—": never guess an ARN or reference.

## Webhook handlers

| Provider | Path | Verifies |
|---|---|---|
| AiSensy | `/api/webhooks/aisensy` | HMAC SHA-256 over raw body |
| Resend | `/api/webhooks/resend` | Svix-style signature |

Idempotency: communications updates are keyed by `(external_id, channel)` — same status delivered twice is a no-op. Inbound WhatsApp messages identify the tenant via the receiving phone number (`whatsapp_numbers` table).

**Important:** webhook handlers run in **system context** because they don't have a session. They write `events_outbox` rows that the poller picks up and routes to subscribed workflows.

---

## The dashboards

Rebuilt 2026-09-29 from the dashboard-cleanup brief (D1–D9): **one metrics
module** under every number, and **named dashboards** picked from a Zoho-style
dropdown instead of `?scope=` tabs. The dropdown holds **six role
dashboards** — Owner, Branch Head, Relationship Manager, Operations,
Insurance Team, Claims — and every one of them lives in Dashboard: none is a
report, a module tab or a page of its own (the owner's instruction after the
first cleanup moved them out).

### One definition per number — `src/lib/metrics/`

Every figure on a dashboard card, the sidebar Tasks badge, My Day's counts and
the list page a card drills into comes from `src/lib/metrics` (`index.ts`
lists the functions). If a screen needs a figure that is not there, add it
there — never write the SQL inside a widget. Each function takes a
`MetricScope` (explicit `tenantId`, then the viewer's access, then the
dashboard filters, each only narrowing). Client facts follow
`investors.rm_id` / `branch_id`; staff facts (tasks, leads) follow the person.

- **Live client** = not deleted, not merged, status not closed/exited
  (`aliveClient`). Active = live and `active`/`redemption_risk`.
- **SIP book** = Σ monthly-equivalent active SIPs of live clients
  (`sipMonthlySql`, one factor table for SQL and TS).
  `investors.active_sip_amount` is only a cache, written by
  `refreshActiveSipAmount` — call it after any SIP write.
- **New clients** = `onboarded_at` (India date) in the period, never
  `created_at`; imports never default the onboarding date to today. Targets
  are FY figures, achievement is always FY-to-date (`targets.ts`).
- **Health**: `getClientHealth` scores live AND keeps the stored score equal;
  the Clients list calls `ensureHealthFresh` (once a day per firm).
- **Leads**: the Leads board's seven columns (`LEAD_PIPELINE`, incl. the
  `proposal_sent` SOP stage from migration 0222); conversion = Won ÷ all leads
  counted; a converted or onboarding lead is Won. The journey's **Risk Profile
  Done** step (`risk_profiled`, migration 0388, 2026-12-18) sits between
  Meeting Done and Proposal Sent — a canonical stage, shown on the board under
  Meeting Done with a tag. Meeting Done asks for the risk profile (an
  insurance lead goes straight to its proposal); the client's submission moves
  the lead on (`risk_profile.submitted`, forward only). We Care's own journey
  has no such step.
- **Money that moved is BOOKED business** (the firm's decision of 2026-10-07):
  gross, redemption, net business and SIP added / stopped / net SIP on every
  dashboard — tiles, targets, trends, month on month, the FY scorecard, team
  and branch tables — come from Business Entries, every product, over signed
  lines (`lib/metrics/entries.ts` "booked business"; the RM / Branch book's
  version is `lib/dashboard/my/booked.ts`). Never read `transactions` for a
  business figure. AUM, the SIP book BALANCE and SIP rejections stay the
  registrar's, as do the Operations Dashboard's feed views and Brokerage.
- **A filter reaches every card that can honour it, and a figure opens onto
  its own rows** (2026-12-30 audit). List pages read the dashboards' filter
  params through `listClientScope` (`metrics/list-scope.ts`) — with
  `clientWhere` / `srWhere` / `policyWhere`, never their own SQL — and the RM
  desk's client filters travel as `cf_*` params. Business Entries opened from a
  card carries `booked=1` (`bookedEntryIdsSql`). Build links with `links.ts`,
  `bookHref` / `policiesHref` / `newClientsHref`, `registerHref` or the ops
  `srList`; a bare `/dashboard/…` link drops the filter.
- **Days are India's.** The database runs in UTC: use `INDIA_TODAY`, a
  `AT TIME ZONE 'Asia/Kolkata'` date, `timeRangeCond` on lists, and
  `onIndiaTime` around the RM / Branch loaders — never `current_date` or a bare
  `created_at >= '…'::date`.
- `tests/dashboard-numbers-db.test.ts` (needs TEST_DATABASE_URL) checks the
  figures against hand sums under every filter, that team and branch columns
  add up to the tiles, that the six dashboards agree, and runs every card and
  loader under every filter. Add a new card's filter there.
- **No data is not zero**: a firm that has never confirmed a business entry
  has no booked figure (`getBookedBusiness().hasData`), so the card says "—"
  + Record business, not ₹0.

### Named dashboards — `/dashboard/[dashboardId]`

- `/dashboard` redirects to the viewer's default: their own "Set as my
  default" → a dashboard assigned to them (Settings → Dashboards) → the last
  one they opened → their role's default → the Owner Dashboard
  (`resolveDefaultDashboard`). Old `?scope=` links open the role dashboard
  that replaced each view.
- **Six system dashboards** (`src/lib/dashboards/system/definitions.ts`), one
  `dashboards` row each per firm (`is_system`, `system_key`; migration 0223
  and `ensureSystemDashboards` for new firms) so they can be linked,
  favourited and defaulted. Their content lives in code and they are always
  locked. Two kinds:
  - **widgets** — the Owner Dashboard: 33 cards from the widget library (at most
    `MAX_WIDGETS` = 40 on any dashboard), including the Opportunity pipeline
    and Service requests cards (`widgets/pipelines.tsx`, loaders
    `getOpportunityPipeline` / `getServiceRequestBreakdown` in lib/metrics; their
    links open the Opportunities module — which now reads `rm`, `branch`,
    `closed_from` / `closed_to` — and the Service Requests tabs). Clone it to vary it.
  - **centre** — the other five: a full role dashboard built from its own
    brief, rendered under the same header by
    `components/dashboards/system/centres.tsx`, which also applies that
    view's access rule and book. A centre has no cards, so it cannot be
    cloned (the clone API refuses it).
  A system row whose key this build does not define is never shown
  (`canView`).
- **Who sees / edits / shares** — `src/lib/dashboards/platform.ts`:
  `canView`, `canEdit` (creator, `dashboards.manage`, or a share while
  unlocked), `canShare`, `canShareOrDelete` (delete), `allowedShares` (a
  branch head shares only inside their branch). Shares: all / user / role
  (+ subordinates) / branch / team (desk).
- **Sharing a role dashboard** (admins, from its ⋯ menu or Manage
  dashboards): its `'all'` row means "everyone in the roles it's for"
  (`visibleTo`, described by `audience`) and is the default; user / role /
  branch / team rows add people, and dropping the `'all'` row limits it to
  them. A person it is shared with opens the centre too — its drawer, search
  and export routes check `mayUseRoleDashboard` (open-system.ts), not just the
  capability. `ensureSystemDashboards` seeds `'all'` only on rows it creates.
- **Seeing a dashboard never widens what it counts**: every card goes through
  `resolveDataAccess` (`lib/dashboards/team.ts` over `system/access.ts`):
  firm / branch / **team** / self. Team = the viewer plus everyone under them
  in `users.reporting_manager_id` (any depth); their RM filter offers exactly
  those people, and the RM Dashboard gets a "Team member" picker
  (`?member=`). Someone nobody reports to sees only their own. In a centre the
  same rule holds: an own-clients viewer on the Branch Head Dashboard gets the
  one-on-one view of themselves (`rmLocked`), a team lead picks among their
  team (`rmAll={false}`), and the Claims Dashboard has a `self` scope (own
  clients' and own claims) for someone without claims access. The header says
  "Showing: …".
- **Widgets**: metadata in `system/catalog.ts` (sizes S/M/L, max 16, which
  filters each honours), implementations in
  `src/components/dashboards/system/widgets/*`, wired in `registry.ts`. To add
  one: a catalog row + a `{ key, render, csv? }` implementation
  (`tests/dashboard-platform.test.ts` checks every key has one). A card with
  no data returns `body: null` and is not rendered. Consecutive half-width
  cards stand in two columns at their own height (`CardFlow`, `flowSegments`
  — no card stretches to a taller neighbour); one left alone takes the full
  row (`system/sizes.ts` `effectiveSizes`).
  `EmbeddedWidgets` places library cards inside a centre (the Operations
  Dashboard's Compliance tab), on the same implementations.
- **Filters** live in the URL (`system/filters.ts`): `period` (+`from`/`to`,
  India dates, compared with the same period last year), `rm` (`me` = the
  viewer), `branch`, and up to three "+ Filter" fields. "Save filter" and a
  card's personal "Filter this card" are stored in `dashboard_user_prefs`. A
  filter a card cannot use shows "Filter not applied". Drill-down links
  (`components/dashboards/system/links.ts`) send params the list pages read
  with the SAME metric definitions, so a card's count is the list's row count.
  A custom range is read the way it was meant (`resolvePeriod`): dates
  picked backwards are swapped, the end stops at today, and a range that has
  not started falls back to the default period.
- **Saved filters are a named list** (2026-11-24, `lib/dashboards/system/saved-filters.ts`, pure and
  tested): the bar's **Saved filters** dropdown lists the viewer's saved filters for that dashboard —
  pick one to apply it, star one to make the dashboard OPEN with it, rename, delete. **Save filter**
  asks for a name, or — while a saved filter is showing — whether to **overwrite** it or **save as new**.
  Stored in the same `dashboard_user_prefs.saved_filters` column, no migration: `{ items, defaultId }`,
  and the old bare filter state reads as one saved filter that opens by default (the first write converts
  it). `?sf=<id>` in the URL says which is showing; a URL that sets filters still beats whatever opens by
  default. Changes go through `POST /api/dashboards/[id]/prefs` `{ savedFilter: { op: create|update|delete|default } }`
  (`changeSavedFilters`); a name is unique per viewer and dashboard, at most 20. Every dashboard that
  mounts the bar must pass `saved` (widget dashboards: `p.savedList`; Operations: `p.book` via `savedBase`).
- **A filter change must show it is working.** It re-renders the dashboard on
  the server and React keeps the old page up meanwhile — seconds on a busy dev
  server, which read as "the filter does nothing". Every control that changes
  a dashboard's URL (the filter bar, the centres' pickers, period menus,
  client filters, chips) navigates with `useDashboardNav().go`
  (`system/DashboardNav.tsx`); while that is pending the body dims, Apply
  says "Applying…" and the header "Updating…". A new filter control must use
  it too. The filter bar's draft re-syncs whenever the page's filter changes
  (Back / Forward), so the bar never disagrees with the cards.
- **One render**: `DashboardGrid` loads every card (own transaction each,
  `runLimit(4)`), then renders once; `loading.tsx` is the one skeleton.
- Pages: `/dashboard/manage` (All · Created by me · Shared with me · Recently
  deleted, 30-day restore), `/dashboard/new`, `/dashboard/[id]/edit`,
  Settings → Dashboards (role and per-user defaults, `dashboard_defaults`).

### The six role dashboards

Every one reads top to bottom the same way: the headline numbers, what needs
action today, the team, then the analysis and the reviews.

| Dashboard | Default for | What it is | Was |
|---|---|---|---|
| **Owner Dashboard** | owner, compliance, marketing | widgets: KPI row (AUM, SIP book, net business, net SIP added, new clients vs target, clients, insurance premium) · needs attention · client activity · lead pipeline · team · branches · business trend · money movement · SIP health · AUM mix · client mix · top clients · brokerage · premium book · compliance gaps · expiries · automation | `?scope=firm`, Practice Overview, Reports › Practice health |
| **Branch Head Dashboard** | branch head | `BranchCommandCentre` (19 sections) | `?scope=branch`, Reports › Branch review |
| **Relationship Manager Dashboard** | RM, team member | `MyBusinessDashboard` (40 sections) | `?scope=mine`, Reports › My desk |
| **Operations Dashboard** | ops, back office, service team | `OperationsControlTower` (50 sections; tabs Queue · Overdue & escalations · Team load · Rejections · Compliance) | `?scope=ops`, `/dashboard/operations` |
| **Insurance Team Dashboard** | insurance team | `InsuranceCommandCentre` (58 sections) | `?scope=insurance`, Insurance › Overview |
| **Claims Dashboard** | — (insurance team opens it from the dropdown) | `ClaimsControlCentre` (60 sections) | `?scope=claims`, Insurance › Claims desk |

- **Who sees which** is `visibleTo` in definitions.ts: an RM sees only their
  own dashboard, a branch head locked to their branch never sees the Owner
  Dashboard, the owner sees all six. Leads and compliance have no dashboards
  of their own: their cards are on the Owner Dashboard (and compliance on the
  Operations Dashboard's Compliance tab).
- **The old addresses redirect** — Reports › Branch review / My desk /
  Practice health, Insurance › Overview / Claims desk and WORK › Operations
  (`/dashboard/operations`) — through `openSystemDashboard`
  (`lib/dashboards/open-system.ts`), keeping their query string. A viewer who
  may not see that dashboard lands on their own default.
- **A centre builds every link to itself from `basePath`** (`/dashboard/<id>`),
  never a literal path, and reads its own URL params — including the old
  period keys (`mtd`, `fytd`, `pfrom`…), which `/dashboard` passes through
  untouched to a centre and translates only for a widget dashboard.
- **The Owner Dashboard's practice cards** are `lib/metrics/practice.ts`:
  `getStockHistory` (month-end AUM and SIP book as recorded — never
  recomputed), `getSipHealth`, `getAumMix`, `getClientMix`, `getBrokerage`
  (firm-wide only: a brokerage statement is the ARN's) and
  `getAutomationMonth`.
- **Client activity** (Owner Dashboard, `lib/metrics/client-activity.ts`,
  2026-11-14) lists only what a client did THEMSELVES, from where the CRM
  already records it: proposals viewed / accepted / declined / sent back,
  risk profiles they signed (client_otp / client_link), messages they opened,
  clicked or sent, requests raised and services rated through a form, and
  share links used (documents, fact-find, portfolio). Each source is narrowed
  to the viewer's clients before its cut, so an RM never sees another book.

**What "mine" means is defined once** (the Relationship Manager and Branch
Head dashboards), in
[src/lib/dashboard/my/window.ts](src/lib/dashboard/my/window.ts). Everything
hangs off one spine — clients whose `investors.rm_id` is me — and business,
transactions, SIPs, queries and insurance are scoped THROUGH that spine, not
by who keyed the record. Three things are scoped to the user instead, because
they are their work rather than their book: `leads.owner_id`,
`tasks.assignee_id`, `proposals.prepared_by_user_id`. Insurance is scoped both
ways on purpose — premium booked is the policy's business owner (the seller when
they hold a sales role, else the client's RM: `ownerSql`, the same rule and the
same issued policies on every dashboard), the relationship view is
my clients' policies whoever sold them.

Loaders live in `src/lib/dashboard/my/` (window · kpis · clients · pipeline ·
desk); components in `src/components/dashboards/my/` and, for the RM desk's
action sections, `src/components/dashboards/desk/`. The spine's "live" is
lib/metrics' (not closed, not exited); **new clients** count client RECORDS
by onboarding date (`clientRecordsWhereOn` + `onboardedInSql`), the same
definition as the Owner Dashboard, so the three dashboards agree. Each band on the page is
its own `<Suspense>` so My Day paints without waiting for the forty-odd
aggregates below it — and every band's transaction goes through
`runLimit(4)` (`lib/dashboard/run-limit.ts`): unbounded, one render held ~17
of the pool's 20 connections and a few RMs opening their desk together starved
the rest of the process.

**A task reaches a client through TWO links**, and many rows fill only one:
`related_investor_id` (task form, meeting follow-ups, SIP defence) or
`subject_type = 'investor'` + `subject_id` (SIP rejections, onboarding,
documents). Never read one column alone — use `taskInvestor(alias)`,
`taskLead(alias)` or `taskIsAbout(alias, investorSql)` from `window.ts`.
Reading only `related_investor_id` detached every rejection follow-up from its
client and made redemptions look unfollowed.

### Four rules the personal cockpit encodes

- **Stock vs flow.** AUM and the SIP book are BALANCES; their month-on-month
  change is mostly the market. Everything else is money that moved in the
  period. A balance tile says "Balance today" under its name, and the row names
  the period the rest cover, because "My AUM +6.9%" read as sales is the
  classic error. (The tiles used to print "stock" / "flow"; nobody outside
  finance reads those words that way.)
- **Quiet by default.** A section's purpose and caveats sit behind the ⓘ beside
  its title (`InfoTip` in `my/Shared.tsx`), not in paragraphs on the page. A
  zero is grey, an empty comparison line is not drawn, and every cockpit's
  filters fold behind one "Filters" button (`FilterDisclosure`) with what is
  applied still shown as chips. Keep new sections to that: a title, the
  numbers, and an ⓘ if it needs explaining.
- **A null is not a zero.** `Figure` renders an em dash with a reason on hover
  and refuses to print ₹0 for an absent value. "No target set" is not 0%; "no
  ledger imported" is not ₹0 of business.
- **A blank field is a record gap, not a fact about the client.** The insurance
  matrix says "No CRM record", never "needs cover"; risk category is never
  inferred from age or holdings. This is the brief's instruction and the only
  defensible reading — turning empty columns into sales prompts is how a
  relationship tool becomes a mis-selling engine.
- **Severity budget.** Red for overdue and consequential, amber for
  approaching, neutral for everything else including every empty card. An empty
  card is never green: "0 SIP rejections" is not an achievement.

### The dashboard canvas (how the six dashboards look)

`/dashboard/[dashboardId]` wraps every dashboard in `.dash-canvas`; the block
of that name at the end of `globals.css` holds the dashboards' visual layer, so
the rest of the CRM keeps its flat look. Three things it encodes:

- **A card lifts, a tile inside a card does not.** `.card-surface` gets a soft
  shadow under `.dash-canvas`. A figure INSIDE a card is a soft fill —
  `dash-tile`, or `bg-secondary/70` with no border — never a second hairline
  box. Only a card that needs action carries a border, with a tint of its
  severity (`border-destructive/30 bg-destructive/5`, `border-warning/50
  bg-warning/5`).
- **One headline tile anatomy**: label, icon chip in the metric's hue
  (`dash-kpi-chip` + `--c`), the figure with its change beside it (wrapping
  under it on a narrow tile), what the change is against, the trend as a
  full-width strip (`Sparkline wide`), then the facts under a hairline. The
  Owner row is `KpiTile` (business.tsx), RM and Branch `MyKpiStrip`, Insurance
  and Claims their own `Kpi`. A short last row shares the width — never one
  tile alone.
- **Lists of counts** are `dash-row` + `dash-count` (`dash-count-alarm` for
  overdue work only); share-of-whole bars are `dash-bar`; a change against the
  comparison period is a `dash-delta` pill; a person or client in a list gets
  `<Initials>` (Shared.tsx) beside the name where the column has room.
- **A row of tiles is `StatGrid`** (or `dash-stats` with `--cols-sm` /
  `--cols-lg`): flex, not grid, so a short last row shares the width and
  `balancedColumns` picks how many sit across — five asked to fit four take one
  row of five, seven in three go four then three. Never a bare `grid-cols-*`
  for a tile row.
- **One segmented control**: any "this view or that" switch (Today ·
  Tomorrow, MTD · QTD · FYTD, Weekly · Monthly) is a `dash-seg` track whose
  items carry `aria-current` / `aria-pressed`; the chosen one is the raised
  white pill. Filter CHIPS (a category, a threshold) stay tinted chips.
- **An empty list is `dash-empty`**: a soft panel and one sentence, never a
  dashed box.
- **Size to the content, not the screen.** From `lg` the sidebar takes ~250px,
  so a 1024px screen leaves a dashboard ~770px. What goes wide — the dashboard
  header (title beside the filters), the RM/Branch KPI strip (two tiles to a
  row below `xl`) — switches at `xl`, not `lg`. On a phone a card has ~300px:
  fixed-width columns must add up to less (the lead funnel narrows its columns
  below `sm`), a `dash-seg` scrolls inside its card instead of pushing the page
  sideways, and a `Section`'s action slot wraps. A tappable chip is 24px tall
  under `.dash-canvas`. Audited at 375 / 768 / 1024px on 2026-10-01: no page
  scrolls sideways at any of them.
- **A dashboard table shows every row its loader returned.** `.dash-canvas`
  removes `.table-scroll`'s 30rem cap (it cut rows off the worklist and every
  month-on-month table with no scrollbar to say so); a table that wants a cap
  sets `--table-scroll-h` and gets a visible scrollbar.
- **Charts are Recharts on `chart-palette.ts`**, including the RM/Branch trend
  and the investment flow — a hand-drawn SVG in a fixed viewBox scales its
  labels with the card width.
- **The chart set** (2026-10-29, the firm's request for distinctive charts)
  lives in `components/dashboards/charts/`, data in `lib/metrics/book-shape.ts`:
  - Owner: AUM bridge (opening → net money in, registrar-processed → market
    move → now) in Business trend; SIP book bridge (booked added / stopped /
    other) and "still running today, by start month" in SIP health; asset-class
    › AMFI-category treemap in AUM mix; concentration curve in Top clients;
    age bands in Client mix; source → outcome Sankey in Lead sources; RM
    this-period-vs-last-year dumbbell under the Team table; sparkline on Net
    business and an "expected by today" tick on the new-clients target bar;
    and the **Where clients are** card (`client_map`): India shaded by state,
    a dot per city (`lib/geo/india-map.ts` + `india-places.ts`; CC BY 4.0
    outline, pre-2019 so Ladakh draws inside J&K).
  - RM / Branch: a sparkline and a target bar with the pace tick on every KPI
    tile (`kpiSparks`, one shared `loadMyTrend`); Branch: RM growth dumbbell.
  - Operations › Rejections: the "Why SIPs bounced" fishbone
    (`lib/dashboard/ops/rejection-causes.ts`) and the SIP debit calendar.
  - Insurance Team › Renewals: the 90-day renewal bubble timeline.
  Each hides itself when its data is thin. SIP survival is "still active
  today" because the registrar's stop date is not stored — do not draw a
  month-by-month survival curve until it is.
- The centres' sticky toolbar is `dash-toolbar` (frosted); the RM jump links
  are `dash-nav`; the page opens on a soft brand wash painted as the content
  pane's background (`.dashboard-content:has(.dash-canvas)`) — never as a
  layer that needs a stacking context on the canvas, which would put the
  inline `fixed z-50` drawers under the shell's top bar.

The `dash-*` rules sit AFTER Tailwind's utilities, so a utility cannot
override a property they set — a quiet state needs its own modifier
(`dash-kpi-value-empty`, `dash-count-zero`).

### Branch Head Dashboard (was `?scope=branch`)

The Branch Business Command Centre (`BranchCommandCentre.tsx`) is the
branch head's view — 19 sections, in this order: the KPI strip; SIP
exceptions, tasks and service requests, meetings, reviews and proposals;
targets; new clients and the lead funnel, investment flow, book, insurance and
operations, data quality and risk; month on month and the FY scorecard.

**The firm took ten things off it on 2026-09-30 — do not restore them from the
brief:** the jump links, the quick-action buttons (Schedule meeting / Add
task / More), the attention centre and its header chip, the RM scoreboard and
target matrix, redemption watch, the business trend, SIP performance,
relationship opportunities, RM activity and the weekly / monthly review. Their
branch-only components (`AttentionCentre`, `RmScoreboard`, `RmTargetMatrix`,
`BranchSipPerformance`, `BranchActivity`, `BranchQuickActions`) are no longer
rendered anywhere.

- **The branch lock.** A branch head (`isBranchScoped`: branch head, not owner,
  with a branch) WITHOUT `dashboard.view.all_branches` is locked to
  `session.branchId`: the branch view is their default, `?branch=` is
  ignored, `?rm=` is honoured only for someone in that branch, and the Owner
  Dashboard is not in their dropdown. `dashboard.view.all_branches` (owner
  implicitly; grantable per user) lifts the lock and adds the branch picker.
  A branch head with no branch gets an explanation, never a silent widening to
  the firm. `dashboard.view.branch` gates the view itself. All of it is
  decided in `centres.tsx` (`BranchHead`).
- **Same loaders, branch scope.** Everything shared with the personal cockpit
  runs the `lib/dashboard/my/*` loaders with `{ kind: "branch", branchId,
  rmId? }`. Client facts follow `investors.branch_id`; staff facts follow
  everyone whose `users.branch_id` is the branch (departed people included —
  their history happened here).
- **One RM ledger per request** (`lib/dashboard/branch/rm-ledger.ts`). Every
  "by RM" table is a projection of it, and two synthetic rows ("Served from
  other branches", "No RM assigned") make each column sum to the branch figure
  above it. Staff facts read "—" on those rows, never 0.
- **Judgement thresholds are firm settings**, not code:
  `dashboard_settings` (migration 0219), edited at Settings → Dashboard
  thresholds, read with `loadDashboardThresholds(tx)` — NOT
  `getDashboardThresholds()`, which returns bare defaults. Target phasing is
  one of them: `linear` pro-rates annual targets by days, `none` means a
  month or quarter has no target ("Not phased") and the FY scorecard shows no
  "expected by today". Bands (achieved / near / short) come from
  `lib/dashboard/branch/targets.ts`; there is no overall RM score.
- **Drill-down is branch → RM → client → record.** A KPI tile opens its own
  list, an RM name opens the one-on-one view (`?rm=`), client names open the
  record. List pages read `branch=` (investors, leads, SIP rejections) so a
  count opens onto the same rows — a filter only ever NARROWS; the viewer's
  access scope still applies on top. Build list links with `clientsHref` /
  `leadsHref` from `lib/dashboard/my/window.ts`, never a literal `?mine=1`.
- **Voice.** Shared sections take a `voice` (`components/dashboards/my/voice.ts`)
  for their copy and links, so one component says "My client book" or "Branch
  client book" without knowing which page it is on.

### Relationship Manager Dashboard (was `?scope=mine`)

"My Client & Business Dashboard" (`MyBusinessDashboard.tsx`) — the RM's work
desk, client cockpit and target tracker, built from the 40-section RM brief.
Action before analytics: morning priorities → My Day → Needs my attention →
KPIs → targets → the next 7 days → meetings, reviews, book, leads, SIP, flows,
tasks, queries, insurance, risk and data quality → month on month → FY
performance.

**The firm took seven things off it on 2026-10-01 — do not restore them from
the brief:** today's client worklist table, client contact health, my key
clients, relationships requiring attention, where my relationships came from,
my scorecards (weekly / monthly) and the SIP debit health check. Their
components (`Worklist`, `MyContactGap`, `MyKeyClients`, `MyOpportunities`,
`SourceAnalysis`, `ReviewModePanel`, `SipDebitCheck`) stay in the tree for the
Branch Head Dashboard and anything else that uses them; `loadWorklist` still
feeds the morning brief's "Top actions".

- **An RM lands here** (the RM and team member role default). It only ever
  shows the viewer's own book and work, so it needs no capability of its own:
  a director or branch head who carries clients opens the same desk from the
  dropdown.
- **Owner is locked to "Me".** There is no owner picker. Client filters
  (`cat`, `ctype`, `cnew`, `cstatus`, `city`, `src`, `fam` → `BookScope.filter`)
  narrow CLIENT facts only; the RM's own tasks, leads and meetings are not
  filtered.
- **The worklist is the priority.** `loadWorklist` (desk.ts) merges meetings,
  reviews, lead and client follow-ups, tasks, queries, SIP rejections,
  proposals and renewals into one list sorted overdue → due today → category
  → time. Levels are the brief's critical / attention / normal, each row says
  why, and the morning brief's "Top actions" is simply its head — no score.
- **Nothing from another RM's book.** A task assigned over a colleague's
  client shows the name the task already carries and nothing else — no link,
  AUM, category or contact details ("Not in your book").
- **Phones get cards.** The worklist renders one card per action below `md`
  so call / WhatsApp / complete are one tap away; `order-*` classes give the
  brief's mobile order and `lg:order-none` restores the desktop rows.
- **An `sr-only` label inside a scrolling table needs a positioned cell**
  (`<th className="relative">`). `sr-only` is absolutely positioned; in an
  unpositioned `.table-scroll` it escapes the clip and widened the whole page
  to 1063px on a phone.
- **The client page is Design B** (2026-12-16, every firm): a left column
  with the profile (call / WhatsApp / mail / ⋯, Log call / visit), the details
  card (RM and Category change in place) and the Related List; on the right
  `ClientHeadlineTiles` (AUM, SIP book, last contact, next review — "—" with
  the reason, never ₹0), the journey bar and six tabs (Overview · Portfolio ·
  SIPs & goals · KYC & profile · Activity · Documents). Overview opens on
  **Needs attention** (`lib/investors/needs-attention.ts`): the setup
  checklist, the health deductions and late work as one list, blockers first,
  each with its button; the health score is a chip on it. An email or
  WhatsApp a person sends from the client counts as contact
  (`markClientContacted`); automated sends do not.

### Operations Dashboard (was `?scope=ops`)

`OperationsControlTower.tsx`, built from the 50-section operations brief:
pending work, exceptions and ageing first, analytics last. Loaders in
`src/lib/dashboard/ops/`, components in `src/components/dashboards/ops/`.

- **Who lands here.** Operations, back office and service team roles default
  to it; anyone with `dashboard.view.ops` (owner included) opens it from the
  Dashboard dropdown. It is NOT in the sidebar (the WORK → Operations item was
  removed 2026-10-01 at the user's request); `/dashboard/operations` still
  redirects to it for old links.
  Five tabs (`?tab=queue|overdue|team|rejections|compliance`), only the active one
  loads. Compliance is the library's compliance gaps, complaints and expiries
  cards (`EmbeddedWidgets`), through the tower's scope.
- **A request is a task.** The CRM has no transaction-request entity, so
  `opsBase(w)` (`ops/window.ts`) derives it from `tasks`. Ops work
  (`OPS_WORK`) means an operations or back-office department, an ops task
  type, or an assignee with an ops role. `kind` comes from the task type, then
  the back-office particular, then the operations template title, else Other.
  Value is only `meta.boValue`. `pending_with` comes from the assignee's role,
  and overdue from the due date. Query as `WITH ops AS (${opsBase(w)}) … WHERE
  ${opsFilter(w)}`. Registers (queries, SIP rejections, the transaction
  feed) scope with `clientScope(w, alias)` / `selfOnly(w)`.
- **Access is `opsAccess(session)`** (`ops/access.ts`). Scope is firm
  (`task.view.all`), branch (`isBranchScoped` without `all_branches`) or
  self. The audit trail is shown only to the owner and compliance. Contact
  details need `investor.view.*`. The drawer API (`/api/ops/items/[id]`) loads
  through `opsBase`, so an out-of-scope id is simply not found. The export
  (`/api/ops/export?kind=`) parses the same params as the page.
- **What the CRM does not record is said, never zeroed.** It has no
  "validated" or "confirmed by the platform" funnel step, no per-document
  status (there is no documents table), and no rework or internal-error
  field. "Rejected" is the RTA/exchange feed's verdict
  (`transactions.status`), not a task state.
- **Thresholds** `opsEscalateHours`, `opsHighValue`,
  `opsNoUpdateDays` and `opsPlatformPendingDays` live in `dashboard_settings`.
  `loadQueue` derives escalation levels 0–3 from them.
- **URL state.** The shared dashboard filter bar: `period` (+`from`/`to`;
  `parseOpsPeriod` maps it onto the loaders' old keys), `rm` (csv; `me` = work
  assigned to the viewer), `st` (`open` = every unfinished state), and under
  "+ Filter" `branch exec kind prio due pw cat`. View toggles `vh nu hv review
  eod` and `tab` are kept when a filter is applied. "Save filter" stores under
  this dashboard's prefs.

### Insurance Team Dashboard (was `?scope=insurance`)

`InsuranceCommandCentre.tsx`, built from the 58-section Insurance Head brief:
the business strip; today's priorities, attention, renewals due and pending
issuance; the team and its targets; the pipeline; then lines, product,
retention, lost business, clients, corporate, claims, data quality and the
reviews. Loaders are in `src/lib/dashboard/insurance/`
and components in `src/components/dashboards/insurance/`.

**The firm took thirteen sections off it on 2026-10-01 — do not restore them
from the brief:** renewal cycle, premium bands, year-on-year by product, the
Personal and Commercial Lines product mix, business source, MF and insurance
relationship, the corporate insurance pipeline and industry-wise commercial
business, claim ageing, claim settlement, claims needing attention, and
renewals and claims together. Their panels (`RenewalCyclePanel`, `BandsPanel`,
`YoyPanel`, `InsMix`, `CoveragePanel`, `CorporatePanel`, `ClaimAgeingPanel`,
`SettlementPanel`, `EscalationPanel`, `RenewalClaimPanel`) are no longer
rendered; the attention cards' "claims needing escalation" link now opens the
Claims Dashboard.

- **One vocabulary, in `lib/insurance/book.ts`.** The policy register
  (`/dashboard/insurance`) reads the same file, so a tile's drill-down shows
  the tile's rows. The CRM has no column for any of these:
  - *Line* is derived from `policy_type` on the firm's MIS split (the same as
    the Insurance Production report): motor, home and other general are
    Commercial.
  - *New vs renewal* comes from `details.businessType`.
  - *Booked on* is `COALESCE(risk_cover_start_date, policy_start_date)`.
  - *Issued* means not proposed, in underwriting or cancelled. *In force* is
    active, claim filed or claim settled, because a claim moves a policy off
    `active`.
  - *Business owner* is the seller when they hold a sales role, else the
    client's RM. `sold_by_user_id` defaults to whoever keyed the policy.
  - *Branch* is the client's branch. A policy's `branch_id` is the keyer's
    branch.
- **Renewal history lives only in `audit_log`.** Mark renewed writes the due
  date it cleared (`before.nextPremiumDueDate`), and retention is measured from
  it. Renewal premium is one installment per event, from the policy's second
  year (`SECOND_YEAR` in `window.ts`). Lost business is dated from the audit
  trail too; a lost policy with no audit row counts as "undated", never in a
  period.
- **Access is `insuranceAccess()`.** The view needs `dashboard.view.insurance`
  (insurance_team by default). The firm-wide book needs `insurance.view.all`
  (no role by default; tick it for the Insurance Head) or the register's
  existing manager caps. A branch-locked head sees their branch; anyone else
  sees their own book. The client drawer (`/api/insurance/command-centre/clients/:id`)
  loads through the same scope.
- **Heads see the team, everyone else their own** (We Care, 2027-01-01; the
  `insuranceTeamLines` switch). An insurance-team login without "See the whole
  firm's insurance book" gets `session.insuranceOwnBook`
  (`lib/auth/insurance-line.ts`): policies they sold, claims they handle,
  opportunities and RFQs they own, those clients, and everything of a client
  they are the RM of. The rule is `ownBookSql` (`lib/insurance/staff-line.ts`);
  a new insurance list must go through `register-access` or use it.
- **Targets** are firm-scope `annual_targets` keys (`insurance_business`,
  `insurance_personal`, `insurance_commercial`, `insurance_new`,
  `insurance_renewal`, `insurance_new_clients`, `insurance_policies`,
  `insurance_corporate_clients`). They are set at Settings → Targets →
  Insurance targets (`settings.dashboard`). A branch reads its branch
  `insurance_business`, and an RM their KRA. Under a line, product or client
  filter a target reads "Not for a filtered view" (`targetsComparable`), never
  a percentage of a target that describes the whole book.
- **Filtered out is not zero.** With the dashboard on one line, the other
  line's card, table, product mix and comparison row are hidden or say
  "Filtered out", and the sections' own Personal / Commercial switches go away
  (`lockedLine`). A new per-line section must do the same, or it prints
  "₹0 → ₹0, No change" for business nobody looked at.
- **Thresholds**: `insHighPremium`, `insIssuanceSlaDays`, `insHighClaim` and a
  now-configurable `claimSlaDays`.
- **Postgres trap:** `${date}::date - ${n}` with an untyped parameter is read
  as date − date, which is an integer. Cast the parameter (`${n}::int`), or
  comparing a date to it fails.

### Claims Dashboard (was `?scope=claims`)

`ClaimsControlCentre.tsx`, built from the 60-section claims brief: the claims
team's live queue — the headline figures; attention, the escalation centre,
the worklist, high-value and stale claims, documents and queries; the owners
and branches carrying them; then lifecycle, ageing, TAT, settlement,
rejections, lines, insurers, trends and reviews. Logic is in `src/lib/dashboard/claims/`, components in
`src/components/dashboards/claims/`.

**The firm took most of it off on 2026-10-01 — do not restore them from the
brief:** the attention cards and escalation levels, the escalation centre,
pending with, client service, insurer / TPA queries, owner workload and
workload distribution, branch-wise and RM-wise claims, the lifecycle, TAT,
TAT by claim type and by insurer, cashless and reimbursement, claimed vs
settled, settlement monitoring, grievance and legal, claim type and mode
analysis, data quality, the trend, the daily flow and today's closure, the
weekly / monthly review and the FY scorecard. What stays: the KPI strip and
value summary, the worklist, high-value, stale and no-next-action claims,
documents, the status breakdown, ageing, rejected claims, the two line panels
and insurers. The removed sections' components and analysis functions are no
longer rendered anywhere (the claim drawer and filters still use the shared
vocabulary).

- **One read, then pure functions.** `loadClaimSet` (`set.ts`) loads every
  claim the page can say anything about — open now, or intimated / closed
  since the earliest date any section looks back to — with its status
  history, next action and last client contact attached, and derives each
  claim's state for today (days open, pending with, documents, flags).
  `analysis.ts` and `review.ts` compute every section from that array with no
  further queries; the drawer (`detail.ts`) loads one claim through the same
  set, so it can never disagree with the page.
- **Status history lives only in `audit_log`.** Every claim create / update
  writes the status before and after. "In this status since", query counts,
  stage timestamps and the rejection / withdrawal date all come from there;
  a claim closed with no settlement date and no status change on record is
  dated from its last edit, and says so.
- **What the claim does not record is never a figure.** There is no approval
  step or approved amount, claim number, TPA, hospital, rejection reason,
  legal stage, priority or pending-with field. Pending with is DERIVED from the
  status (`PENDING_WITH` in `lib/insurance/claims-book.ts`); claim mode
  Grievance is the only legal marker and is kept out of TAT; high value stands
  in for priority in the worklist order. Each place such a field would appear
  says "Not recorded".
- **A claim's next action is a task** with `meta.claimId`, created by
  `POST /api/insurance-claims/:id/follow-up` (insurance.write + the task
  rules). Its earliest open one is the next action; an open claim with none is
  an exception. Status, owner and settlement changes go through the claim's
  own `PATCH /api/insurance-claims/:id`.
- **The document checklist follows the product** (`lib/insurance/claim-checklist.ts`,
  shared with the claim page's `ClaimDocuments`). Keys are the stored
  `docType`; the original eight keep their spelling.
- **Access is `claimsAccess()`.** `dashboard.view.claims` (insurance_team by
  default) opens it; claims are firm-wide there, as on the claims register,
  except for a branch-locked head. The drawer and search routes
  (`/api/claims-control/…`) apply the same scope.
- **Thresholds** are firm settings: `claimSlaDays` (a claim open too
  long, on the Insurance dashboard), `claimDocsDays`, `claimQueryDays`,
  `claimAssessDays`, `claimNoUpdateDays`, `claimClientUpdateDays`, and
  `insHighClaim` for high value. `hv`, `nu` and `cu` presets change one view only.
- **`.table-scroll` caps a table at 30rem and hides its vertical scrollbar.**
  The worklist and every claim list use `overflow-x-auto` instead — the cap
  silently hid claims below the eighth row.

### Per-RM history (`rm_snapshots`, migration 0217)

"My AUM vs last month" is units × NAV a month ago. It cannot be recomputed —
it has to have been recorded, and `firm_snapshots` has no RM dimension. The
nightly `firm-snapshot-recorder` now writes one `rm_snapshots` row per
(tenant, RM, day) alongside the firm row. Until a month of it exists, the tile
says so rather than approximating AUM-then as AUM-now minus net flow, which
would credit the RM with every point the market moved.

### Seeing the authenticated app locally

`NO_AUTH=1` is dead — [src/middleware.ts](src/middleware.ts) explains at length
why it cannot be revived. Use `node scripts/dev-session.mjs`, which mints a
session cookie directly (signs the same JWT, writes the `user_sessions` row the
revocation check requires) with no password anywhere. It refuses to run unless
`NODE_ENV` is not production **and** `DATABASE_URL` points at localhost, and it
can only wake a user that already exists in the local database.

```bash
node scripts/dev-session.mjs            # uses DEMO_USER_ID
```

---

## The UI system

A UI audit on 2026-09-21 found the same defect in many shapes: there was no
component layer, so every screen re-decided what a button, a card, a badge, a
table and an empty state look like. 818 hand-written `btn-*` across 289 files,
179 files hand-rolling `<table>`, 474 distinct empty-state strings. These
primitives are the fix. **Reach for them before writing utility classes.**

| Use | Instead of |
|---|---|
| `<Button>` / `buttonClass()` — `@/components/ui/Button` | `className="btn-primary"` |
| `<Card>` + `<CardHeader>` — `@/components/ui/Card` | a `card-surface` div with an ad-hoc header |
| `<Badge>` — `@/components/ui/Badge` | a hand-tinted `chip` |
| `<Field>` / `<FieldSection>` — `@/components/ui/Field` | a bare `<label>` next to an input |
| `<DataTable>` — `@/components/ui/DataTable` | a hand-rolled `<table>` |
| `<EmptyState>` / `<InlineEmpty>` — `@/components/common/EmptyState` | a bespoke "No … yet." string |
| `<FormActions>` — `@/components/ui/FormActions` | a submit button at the bottom of a long form |
| `confirmDialog()` / `promptDialog()` — `@/components/ui/ConfirmProvider` | `window.confirm` / `window.prompt` |
| `<FileDrop>` — `@/components/ui/FileDrop`: wrap the area that holds an `<input type="file">` (or pass `target`) and files can be dragged onto it; the drop goes through the input's own onChange, accept and multiple | a file field that can only be clicked |
| `formatMoney` / `formatDate` — `@/lib/format` | a local `toLocaleString` / `toLocaleDateString` (109 sites migrated 2026-09-21; the ~19 left carry a timeZone or ISO intent) |

Three rules the primitives encode, worth knowing even when you don't use them:

- **One primary action per screen.** `variant="primary"` is the thing the user
  came to do. Everything else is `secondary` or `ghost`.
- **Colour is a signal, not decoration.** `tone="neutral"` for taxonomy (channel,
  source, category); the coloured tones only for status. A lead card that paints
  its source green is spending the same ink as an overdue warning.
- **A column nothing fills is width spent on nothing.** `hideWhenEmpty` on a
  `DataTable` column drops it when no row in the current result set has a value.
  The Clients and Templates tables do this by hand for the same reason.

### Type scale

`tailwind.config.ts` re-points the scale: `2xs` 12px · `xs` 13px · `sm` 14px ·
`base` 16px. Before that, `2xs` was 11px and `xs` was Tailwind's 12px, which put
~60% of the visible text on a content screen at or below 12px. **Do not
introduce arbitrary sizes** (`text-[11px]`): they fail silently in this repo
(see the memory note on arbitrary Tailwind values) and they reopen the floor.

### Colour tokens

`--primary` is the one value a theme sets. `--brand-navy`, `--brand-cyan`,
`--nav-active-bg` and `--ring` are `var()` ALIASES of it — they had all drifted
to the same literal, so five names described one colour and a tenant override
had to set all five. **Never give an alias its own literal value**; if a surface
needs a different colour it needs a new semantic token.

`--metric-*` (ink, dark enough for text on a white tile) and `--chart-*` (fill,
lighter, for SVG geometry) are deliberately two palettes and are not
interchangeable. For Recharts the source of truth is the resolved hex in
`src/lib/dashboard/chart-palette.ts`.

### Tables

Every `<table>` under `.dashboard-content` gets the modern header, row hover
and hairline dividers by default (globals.css, "Every table in the app shell").
A table that must own its look — a calendar grid, a print sheet, a pivot —
opts out with `className="table-raw"` on the `<table>`. Author classes on
`<th>`/`<tr>` still win. This is what made 180 hand-rolled tables consistent
without migrating them; `<DataTable>` is still the right choice for NEW lists
because it also hides empty columns and renders the standard empty state.

### Number fields take no letters

`NumbersOnlyGuard` (root layout, rules in `lib/forms/numbers-only.ts`) stops
letters in every field marked as a number: `type="number"` / `"tel"`, or
`inputMode="decimal"` / `"numeric"` / `"tel"`. So a new amount, count, pincode
or phone field only needs that mark. Pasting "Rs. 5,000/-" gives 5,000; a paste
with words ("5 lakh") is refused, never cut down to 5. A field that shows the
number keypad but takes letters (a date typed "5 Jan", a 2FA backup code)
opts out with `data-letters="ok"`.

### Mobile numbers: country code, then the number

`PhoneField` (`components/ui/PhoneField.tsx`, rules in `lib/phone`) is the
mobile box everywhere: a country code (India first), then only as many digits
as that country has. `value` / `onChange` carry the stored form: **an Indian
number is its ten digits, any other is "+" and the full number**
(`+971501234567`), so bare digits are always Indian. For a wa.me link or the
SMS gateway use `intlDigits()`; never strip the "+" and count ten digits (a
Singapore number is ten digits WITH its 65). Office phones (firm, branch,
insurer helpline) stay plain `type="tel"`: they can be landlines or 1800
numbers. The client login, the pricing page and NSE's own forms stay Indian.

### Hit targets

Nothing interactive under 24px. `.btn-icon` is 32px; native checkboxes and
radios have a 16px floor in CSS; the sidebar pin and task-complete controls
were raised to 24/28px. When adding a row action, use `btn-icon`, not
`p-1` + an icon — that is how 24px buttons crept in.

### Radius

Bare `rounded` is on the token too (`--radius − 4px`). Five radii on one
screen came from it being Tailwind's raw 4px; now every corner derives from
`--radius`.

### Ratchets

`npm run check:labels` and `npm run check:colors` are baseline ratchets: CI
fails only if the count GROWS. Lower the baseline when you migrate a file;
never raise it.

---

## Conventions

- **Tenant id everywhere.** Every domain table has `tenant_id`. Every API call uses `withTenant`.
- **Idempotency keys on side effects.** Workers retry; never double-send.
- **No raw SQL with user input.** Use Drizzle queries or the filter compiler. If you must `tx.execute(sql\`...\`)`, parameterize.
- **Catalog-driven UI.** New queryable fields go in the catalog, not the UI.
- **Versions are immutable.** Don't edit `workflow_versions.graph` after publish; bump the version instead.
- **Compliance is not optional.** Every outbound passes through the gate. No bypass flag exists.
- **Use the UI primitives.** See "The UI system" above. A new hand-rolled button, table or empty-state string is a regression.
- **No native dialogs.** `window.confirm` / `window.alert` / `window.prompt` are banned in app code — use `confirmDialog()` / `notify` / `promptDialog()`.
- **A state change does the same thing on every path** (audit of 2026-12-08).
  When a status, stage or date has side effects — a meeting completed, a
  lead's stage, a ticket closed, a client made inactive, an entry confirmed —
  they live in ONE helper (`applyMeetingCompleted`, `transitionTo`,
  `applyInactive`, `onEntryCounted`, `onProductBooked`,
  `cancelOpportunityInflow`, `recordLeadContact`, `afterRuleFieldUpdate`), and
  every path that makes the change calls it: create-as-done, edit, bulk, the
  Excel / Zoho / RTA imports, mobile, macros and workflow rules. A raw
  `UPDATE … SET status` / `SET stage` is how a client stayed "review due" after
  their meeting. Dates move forward only; a person's choice (a member's RM) is
  never re-applied by a later import. The undo has a helper too: a completed
  meeting cancelled, deleted or moved off "completed" gives back the review it
  recorded (`unwindMeetingReview`). An entry's SIPs are registered once
  (`registerEntrySips`, audit `business_entry.sips_registered`) and never next
  to the same SIP already in the book; the nightly scan's `backfillEntrySips`
  catches entries counted without it.
- **Never put a backtick inside a `sql\`…\`` template**, including in a `--` comment. It closes the JS literal, and the error you get names a SQL identifier ("Expected `)` but found `follow_up_task_created`"), which sends you looking at the query instead of the quoting. Write the column name bare.
- **A server component cannot CALL a function exported from a `"use client"` module.** It fails only at runtime, never in `tsc`. Helpers meant for both sides live in a plain module and are re-exported from the client one — `humanise` in `@/lib/format`, `buttonClass` in `@/components/ui/button-class`.

---

## Common tasks

### Add a new pre-built recipe
1. Create `src/lib/recipes/<your_recipe>.ts` exporting a `RecipeDef`.
2. Add it to `ALL_RECIPES` in `src/lib/recipes/index.ts`.
3. Re-run `npm run seed`.

The recipe will appear at `/dashboard/workflows/recipes/<key>`.

### Add a new schema table
1. Create `src/db/schema/<your_table>.ts` (pattern: import `id`, `tenantId`, `timestamps` from `_shared.ts`).
2. Re-export from `src/db/schema/index.ts`.
3. In the table's migration, add `ENABLE` + `FORCE ROW LEVEL SECURITY` and a `tenant_isolation` policy (copy a recent migration; `npm run check:rls` fails CI otherwise). Do NOT rely on the stale `tenant_tables` array in `0001`.
4. Run `npm run db:generate` then `npm run db:migrate`.

### Fresh databases and the migration chain

`npm run migrate:all` builds a complete schema from an EMPTY database — CI's
"Migrate · RLS coverage" job depends on it (migrate → `check:rls` → DB-backed
vitest). That only became true on 2026-09-07; before that the chain was
missing what early databases had received from `drizzle-kit push`:

- `0000_base_schema.sql` — the 59 original tables, reconstructed from
  `meta/0000_snapshot.json` (the 0000 SQL was never committed).
- `0044a_financial_plans.sql` — the one table no migration ever created.
- `0151a_push_only_columns.sql` — three push-only columns
  (`subscriptions.modules_override`, `subscriptions.allowed_fields`,
  `users.permissions`).

A file whose header carries `-- migrate:skip-if-table-exists <table>` is
recorded as applied WITHOUT executing wherever that table already exists
(production, every dev DB), so those bootstrap files only run on an empty
database. Rules that follow from this:

- **Never rely on `drizzle-kit push` to ship schema.** Every table and column
  in `src/db/schema` must be created by a migration, or a fresh database
  silently lacks it. `scratch/`-style parity check: `drizzle-kit pull` the fresh
  DB and diff against `generateDrizzleJson(schema)` — no `CREATE TABLE` /
  `ADD COLUMN` may appear.
- **A migration may only reference objects that exist at its point in the
  chain.** `0001a_rls_policies.sql` skips tables that don't exist yet for this
  reason; prefer `IF NOT EXISTS` / `to_regclass()` guards over reordering
  applied history.
- Lettered suffixes (`0044a`) slot a file between two applied numbers without
  renumbering history; `check-migration-dups` accepts them.

### Add a new queryable field on investors
1. Append a `FieldDef` to `investorCatalog.fields` in `src/lib/filter/catalog.ts`.
2. The filter builder, segment compiler, and AI assistant pick it up automatically.

### Run a workflow manually for testing
```ts
import { startRun } from "@/lib/workflow/runner";

await startRun({
  tenantId: "...",
  workflowId: "...",
  triggeredBy: "manual",
  subjectType: "investor",
  subjectId: "...",
});
```

The worker process drains queued runs in a tight loop (default 500ms).

---

## Running the server

### Local dev — `npm run dev`

Wrapped by `scripts/dev-server.mjs`. The wrapper does three things that
plain `next dev` doesn't:

1. **Bounds the Node heap to 5 GB** via `--max-old-space-size` (override with
   `NEXT_HEAP_MB`). Without a bound, the dev server's HMR cache grows
   unbounded — we've seen the process at 12 GB after a long session, at which
   point Windows page-thrashes and every HTTP request hangs at "loading". With
   the bound, V8 OOM-crashes cleanly instead.

   **The bound also sets Next's own restart threshold.** Next watches the heap
   against this limit and recycles the dev server as it approaches it
   (`⚠ Server is approaching the used memory threshold, restarting...`),
   killing every in-flight request. A streaming RSC navigation cut that way
   reaches the browser as `TypeError: network error` with no stack into this
   app, so it looks like a bug in whatever page was open. At the old 3 GB it
   fired every few minutes — the server idles at 1.8–2.4 GB once the dashboard
   cockpits, reports catalog and ops tower are compiled, so one recompile spike
   tripped it. If you see that overlay, check this ceiling before debugging the
   page.
2. **Frees port 3000 before starting** — kills any stale `node.exe`
   listening on the port so a half-dead previous instance doesn't block
   the new one.
3. **Auto-restarts on crash + on `/api/health` timeout**, up to 5
   restarts inside a 5-minute window. If it crashes more than that,
   the wrapper gives up loudly — that's a real bug, not memory creep.

If you need the old behaviour (no wrapper) for debugging, use
`npm run dev:raw`.

### Verifying a production build — `npm run build:check`

**Never run a bare `next build` while `npm run dev` is up.** Both write to
`.next`, they race on the build manifest, and you lose the dev server to
`ENOENT … _buildManifest.js.tmp.*` while the build fails with a misleading
`Cannot find module for page: /api/…`. `npm run build:check` builds into
`.next-verify`, deletes it afterwards, and restores `tsconfig.json` — which
`next build` rewrites every time to add `<distDir>/types` to `include`, leaving
a dangling path that makes `tsc --noEmit` fail with TS6053.

### Production / demos / end-user delivery — `npm run start:prod`

This runs `next build && next start`. **None of the dev-server
instability applies here** — there's no HMR cache, no module
re-imports on save, no growing memory. This is what you run when
showing the CRM to a client. The build artefact in `.next/` is portable
and can be served from any Node host.

For staging or longer-lived environments, run `next start` behind a
process supervisor (pm2 / systemd / Docker `restart: unless-stopped`)
so the OS handles crash recovery for you.

### Why a push turned red, and the two guards against it (2026-12-17)

Of the last 100 deploy runs 89 passed; the 10 that failed were the `as any` ratchet (4), the image build failing
to fetch a Google font (3), and tests for a new column / feature (3). A red run never reaches production (CI or
the disk gate stops it first), but each one is a wasted deploy.

- **Fonts are files, not a build-time download.** Inter and Plus Jakarta Sans live in `src/fonts/` (variable
  woff2, latin, SIL OFL licences beside them) and load with `next/font/local` (`app/layout.tsx`,
  `lib/landing/font.ts`). Never import `next/font/google` again: `tests/fonts-self-hosted.test.ts` fails on it.
  A new face = a woff2 in `src/fonts/` + `localFont`.
- **Pre-push hook** (`.githooks/pre-push`): runs the fast CI guards (`check:asany`, `check:rbac`, `check:migrations`,
  `check:colors`, `check:mathimports`) before a push leaves the laptop. Install once per clone with
  `npm run hooks:install`; `PREPUSH_TYPECHECK=1 git push` adds `tsc --noEmit`; `SKIP_PREPUSH=1 git push` bypasses
  it once. It is not run in CI or Docker (nothing sets `core.hooksPath` there), so it cannot break a build.
- Fix the code when a ratchet fails (type the value) — never raise a baseline.

### How a push reaches production — the verified artifact (2026-10-15)

The production box **never builds**. A push to `main` runs ONE workflow
(`.github/workflows/deploy.yml`, "Deploy to AWS (EC2)"):

```
CI once (ci-core.yml) → build the slim image on a standard arm64 runner
  → runtime-files gate → docker save | zstd + manifest
  → S3 verified/<commit>/<runId>-<attempt>/  (OIDC role aina-crm-github-deploy: PutObject only)
  → SSM → box: disk gate → download → artifact-verify.sh → docker load
  → migrate → schema guard → blue/green switch  (scripts/artifact-deploy.sh, run-deploy-artifact.sh)
```

- **Only CI can create a verified artifact; the box can only read it.** The GitHub
  role has `s3:PutObject` on `verified/*` (no Delete); the instance role has
  `s3:GetObject` on `verified/*` (no Put, no List). Keys carry the full commit SHA and
  run id + attempt, so a key is never reused (a re-run bumps the attempt).
- **The box refuses** a wrong commit, failed CI, shadow flag, wrong architecture, a
  stale artifact (> 14 days) or any SHA-256 mismatch — against the manifest AND
  against the digest the build job passes inside the SSM command.
- **Disk gate** (`scripts/disk-gate.sh`) aborts before any download/load; the log
  prints CURRENT FREE / REQUIRED FREE / ARTIFACT SIZE / IMAGE SIZE / SAFETY HEADROOM.
- **Every deploy measures itself** (`scripts/deploy-sampler.py`): the workflow log ends
  with `=== DEPLOY METRICS ===` (host RAM, swap, dockerd RSS, container peaks, disk,
  durations). A normal deploy takes ~1 minute on the box.
- **Anything the image needs at runtime must be IN the image.** The old on-box
  `COPY . .` silently carried untracked files (`rds-ca.pem` — the first verified
  deploy failed on it, safely). The build job has a gate for the files production
  needs; add to it when the box starts depending on another file.
- **Emergency path**: `deploy-legacy.yml` (manual) still builds on the server. Docs-,
  mobile-, terraform-, artifacts- and reports-only pushes do not deploy.
- Pushes to a branch run `ci.yml` (cancelled by a newer push); `main` is validated by
  the deploy workflow, never twice. Don't dispatch a deploy while another one is
  *pending*: GitHub keeps only the newest pending run per concurrency group and
  cancels the older one.

### Production change control — one change at a time

Since 2026-10-09 (the firm's rule) only ONE session or person changes
production at a time: a deploy, a rollback, an RDS change, a security group,
a container restart. The lock lives on the box (`scripts/prod-lock.sh`,
installed as `~/prod-lock.sh` by every deploy) and is reached from a laptop
through SSM:

```bash
bash scripts/prod-change.sh status
bash scripts/prod-change.sh acquire "Resize RDS to small" "<your session name>"
bash scripts/prod-change.sh release "<your session name>" "PASS: health ok"
bash scripts/prod-change.sh history
```

- **Check, then acquire, before any production change.** Exit code 3 means
  someone else holds it: STOP and wait — never work around it.
- **Release only after your health checks pass.** `ssm-deploy.sh` and
  `rollback-bluegreen.sh` take and release it themselves (released only when
  `/api/health` answers 200; a failed deploy releases it only if the colour
  still serving is healthy). A deploy waits up to 30 minutes for the lock.
- **No administrator key for a deploy, and no long-lived AWS key at all.**
  `manual-deploy.sh` and `prod-change.sh` use the SSO profile
  `aina-deploy` (IAM Identity Center permission set AinaDeploy, 1-hour
  credentials, MFA at login; `scripts/aws-deploy-role.sh`): upload under the
  artifacts bucket's `releases/` and SSM commands on the production instance,
  nothing else (no RDS, IAM, security groups or other buckets). Sign in first
  with `aws sso login --profile aina-deploy`. Infrastructure work uses
  `--profile aina-admin` (AinaInfraAdmin) and read-only monitoring
  `--profile aina-ops` (AinaOpsReadOnly).
- **A deploy inside a wider change**: take the lock under a space-free session
  name, then `DEPLOY_SESSION=<that name> FORCE=1 bash scripts/manual-deploy.sh
  <sha>`; `ssm-deploy.sh` sees `held-by` and deploys under it without
  releasing, so you release after your own checks.
- Every acquire / release is appended to `~/prod-change.log` with the change,
  the session and the start time. `force-release` exists for a human clearing
  a dead session's lock, and is logged as such.

### Database roles in production

The web app and the worker connect ONLY as `mfd_app` (`APP_DATABASE_URL`):
no superuser, no BYPASSRLS, so Row-Level Security is enforced on every
query. Since 2026-10-09 neither container even receives the master login.

- `mfd_master` (`DATABASE_URL`) lives in `~/app/.env.migrate` on the box
  (mode 600) and only the `migrate` compose service loads it — the deploy's
  migrate, type-check and schema-guard steps.
- A maintenance script that needs DDL or the master (anything reading
  `process.env.DATABASE_URL` directly: apply-migration, migrate-tolerant,
  check-rls, verify-rls-isolation, provision-app-role, cleanup-ahpal-rta,
  reset-tenant-book, diagnose-rta-mailback) runs as a one-off, under the
  change lock:
  `docker compose -f docker-compose.prod.yml run --rm migrate npx tsx scripts/<x>.ts`.
  `docker exec app-worker-1 …` gives you `mfd_app` only.
- Never add `DATABASE_URL` back to `.env.production`.

### Health check

`GET /api/health` returns 200 + a small JSON if the process and the DB
are both responsive, or 503 if the DB is unreachable. Used by
`scripts/dev-server.mjs` and by any external uptime probe.

---

## What's deferred / not yet wired

> **Note:** Auth and billing are NO LONGER deferred — both are wired end-to-end
> (see "Already built" below). This list is now the genuine roadmap.

- **BSE Star MF + NSE NMF II** — transaction execution
- **CAMS/KFintech reverse feed parser** — daily reconciliation
- **Investor mobile app** (React Native)
- **Video session suite**
- **AI assistant Tier 2 RAG** (per-tenant vector index)

These have clear hooks in the schema and architecture; pick them up in roadmap order (see README "What's left").

### Already built (commercial readiness)

- **Send durability** — every outbound goes through the delivery ledger
  (`lib/comms/durable-delivery.ts`, `communication_deliveries`), which commits
  on its OWN transaction, keyed by a key stable across retries
  (`wf:<run>:<node>:<step>` for a workflow send). A step that rolls back after
  the provider accepted the message finds "sent" on retry and never sends
  again; a send interrupted mid-call is marked "unknown" for reconciliation,
  never re-sent. Pinned by `tests/durable-delivery.test.ts`. (This was listed
  as deferred long after it shipped.)
- **Client limit vs the registrar** (the firm's decision of 2026-10-26):
  clients added by hand, CSV or lead conversion stop at `packages.maxInvestors`
  (`assertInvestorQuota`); an RTA import is NEVER cut short — the registrar's
  book is the firm's real data. After every RTA import a firm over its limit is
  told (`lib/billing/client-limit.ts`, each owner once a day,
  `plan.client_limit`) and Billing shows how far over it is.
- **A cancelled or deleted firm loses every saved credential at once**
  (`revokeAllTenantCredentials`, NDA v3.1 clause 8.2), RTA ZIP passwords (retired ones
  too) included. **Viewing a saved RTA ZIP password** is one click on the eye
  (`/api/integrations/rta-mailback/reveal`, owner / `settings.users`, audited `rta_mailback.password_viewed`, 60 per 15 min). The
  sign-in-password prompt of NDA v3.1 clause 8.2 was REMOVED on 2026-12-16 at the firm's instruction: publish a new NDA version that says so. `promptDialog({ secret: true })` returns the
  answer untrimmed.
- **Disconnecting an integration erases its saved key / token** (NDA clause 8.2):
  `disableTenantIntegration` writes an empty encrypted config, Zoho drops its
  client secret and refresh token, NSE its secret and licence key. RTA ZIP
  passwords are the exception the NDA states: a removed one is kept as
  "retired" until the firm uses "Forget retired passwords".
- **Per-firm SMS sender** — Settings → Integrations → MSG91 SMS (owner only):
  the firm's own MSG91 auth key and 6-character DLT header, stored encrypted
  in `tenant_integrations` (provider `msg91`); without it SMS falls back to
  the platform's shared key and sender.

- **Authentication** — fully wired: JWT (HS256) sessions verified in Edge
  middleware with a DB revocation check, separate MFD vs platform-admin cookies,
  login / logout / forgot / reset / 2FA, and self-serve signup. The RLS
  `app.tenant_id` is set from the verified session in every `withTenant`.
- **Self-serve onboarding** — signup creates tenant + owner + HQ branch + trial
  subscription + master seeds + default recipes in one transaction, then issues
  an **email-verification** token (migration 0123; owner is logged in but
  `users.email_verified_at` is null until confirmed, and inviting a team is
  gated on the inviter being verified).
- **Team management** — email invites with set-password-on-accept, role
  assignment, seat limit (`packages.maxUsers`) enforced at invite, offboarding
  with client redistribution. `platform_admin` is never tenant-assignable.
  An employee's profile (`/dashboard/employees/[id]`) is editable only with
  `settings.users` — the save route's own rule, passed to the form as `canManage`
  (a viewer without it sees it read-only with a note, never a "forbidden" on Save).
  Taking Owner / Admin off YOUR OWN profile asks first: you cannot give it back to
  yourself afterwards, another owner has to.
- **A team login without an email** (2026-11-27, `lib/auth/username-login.ts`): Add team member → Username & password
  (`POST /api/employees/create-login`, `settings.users`, seat limit, only an owner makes an owner). The login is active at once.
  The username is stored in `users.email` as `<username>@login.invalid` (a reserved domain), unique across the platform; both
  sign-in routes map a typed value with no "@" to it. NEVER mail or print that value: use `realEmail()` for anything sent or
  shown to a client, `loginLabel()` on screens (the mail adapter and `sendSystemEmail` refuse it as a backstop). No self-service
  password reset — an admin uses Set password. **Adding an email later** (the card on the person's profile,
  `POST /api/employees/[id]/email`, username logins only; migration 0298) makes it `users.email` — reset and CRM mail then
  reach them — and keeps the username in `users.login_username`, which both sign-in routes also match. The address must be
  unused platform-wide with no pending invite; it starts unverified.
- **AINA support sets a team member's password** (2026-11-21, Aina Admin → MFD tenants → the firm → Team →
  **Set password**; `POST /api/super-admin/tenants/[id]/set-password`, `platform.tenant.edit`): for when the emailed
  reset link cannot reach the person. It REPLACES the current password (one set here earlier included), signs them
  out everywhere (`sessions_invalid_after`, as `/api/auth/reset`), cancels every unused reset link so an older email
  can never put a password back, and is audited `tenant.user_password_set` (masked email, links cancelled — never the
  password). Two-factor still applies. The form has show / generate (14 characters, no look-alikes) and a confirm box.
- **A reset email that does not go says why** (2026-11-21, Shah Financial: every "Send reset link" read "could not be
  sent — check email settings"). `sendSystemEmail` now returns `detail` — the mail server's reason through
  `describeMailError` (authentication, unreachable host, the server's own words) or, when nothing would be tried, the
  config's `problem` (`loadEmailConfig`: no username, no password, or a saved password this server cannot decrypt because
  it was saved under another `ENCRYPTION_KEY`). Aina Admin's reset buttons and its Email test show it; a firm admin's
  Team Members page only says the CRM's own email failed. `sendResetEmail` returns the whole result, not a boolean.
- **Billing** — Razorpay recurring auto-debit, HMAC-verified webhook, full
  subscription lifecycle, license gate restricting lapsed tenants to billing +
  support. Client-count quota (`packages.maxInvestors`) enforced on investor
  creation; per-tenant monthly message quota via
  `packages.feature_flags.maxMessagesPerMonth` (see comms pipeline step 5c).

---

## Reading order for a new developer

1. README.md (product overview)
2. This file (developer overview)
3. [src/lib/workflow/schema.ts](src/lib/workflow/schema.ts) — the data shape of a workflow
4. [src/lib/workflow/runner.ts](src/lib/workflow/runner.ts) — how steps execute
5. [src/lib/comms/pipeline.ts](src/lib/comms/pipeline.ts) — how a send actually happens
6. [src/lib/comms/compliance.ts](src/lib/comms/compliance.ts) — the moat
7. [src/lib/filter/catalog.ts](src/lib/filter/catalog.ts) + [src/lib/filter/compiler.ts](src/lib/filter/compiler.ts) — the AST + how it becomes SQL
8. [src/lib/recipes/sip_rejection_followup.ts](src/lib/recipes/sip_rejection_followup.ts) — a representative recipe
9. [src/workers/outbox-poller.ts](src/workers/outbox-poller.ts) — the event spine

After that, the rest is fill-in-the-blanks.
