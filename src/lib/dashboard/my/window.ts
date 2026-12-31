/**
 * The shared frame every "book" loader works in. SERVER-ONLY.
 *
 * ── One set of queries, three books ─────────────────────────────────────────
 *
 * The Relationship Manager Dashboard and the Branch Head Dashboard ask the
 * same questions of different books — "what is the AUM", "which reviews are
 * overdue", "how many SIPs bounced". They run the SAME queries; only the
 * spine differs. A figure on the branch dashboard and the sum
 * of that figure across the branch's RMs therefore cannot disagree about what
 * the figure means, because there is only one definition of it.
 *
 *   rm      clients whose `investors.rm_id` is the user
 *   branch  clients whose `investors.branch_id` is the branch
 *           (optionally narrowed to one RM's clients within it)
 *
 * ── Client facts and staff facts ────────────────────────────────────────────
 *
 * The attribution rule — mixing the two silently double-counts:
 *
 *   CLIENT facts (AUM, SIP, flows, reviews, queries, new clients) go through
 *   the client spine — the branch that owns the relationship.
 *
 *   STAFF facts (meetings held, tasks, proposals written) go through the
 *   people: the user themselves, or everyone whose `users.branch_id` is the
 *   branch. An Ahmedabad RM meeting a Surat client adds the meeting to
 *   Ahmedabad and the client's AUM to Surat — the correct reading of both.
 *
 * Leads sit in between: a lead has no client record yet, so it belongs to the
 * branch it was captured in (`leads.branch_id`), falling back to its owner's
 * branch when that was never recorded.
 *
 * Insurance is scoped both ways on purpose, because both briefs ask for both:
 * premium BOOKED is `sold_by_user_id` for a person and `insurance_policies.
 * branch_id` for a branch ("business attributed to this RM / sourced from own
 * branch"), while the insurance relationship view is the book's CLIENTS'
 * policies whoever sold them. Different numbers, labelled differently.
 */

import { sql, type SQL } from "drizzle-orm";
import { collaboratorSql } from "@/lib/tasks/collaborators-sql";
import { onboardedDateSql } from "@/lib/metrics/new-clients";
import { sipMonthlySql } from "@/lib/metrics/sip";
import { expandLeadSources } from "@/lib/leads/sources";
import { STATUS_IN_FORCE, STATUS_ISSUED_EXCLUDED, branchSql, inList, ownerSql } from "@/lib/insurance/book";
import { POLICY_FROM } from "@/lib/metrics/insurance";

/**
 * Client filters — narrow the CLIENT spine, and with it every client fact on
 * the page (book, AUM, flows, reviews, SIPs, queries, insurance, risk, data
 * quality, contact). Staff facts — the person's own tasks, meetings, leads and
 * proposals — are the person's work, not a slice of the book, and are not
 * filtered; the filter bar says so.
 *
 * Applied in ONE place (spine, below), so a new section inherits the filters
 * by using clientIds / clientsWhere / clientsWhereOn and cannot forget them.
 */
export type ClientFilter = {
  /** Client category letters; "none" is the uncategorised bucket. */
  categories?: string[];
  type?: "head" | "member" | "individual";
  /** By onboarding date, like every new-client figure: "new" = onboarded on or after `since` (the FY start); "existing" = before it. */
  cohort?: { kind: "new" | "existing"; since: string };
  activity?: "active" | "inactive";
  /** Matched case-insensitively against the address city. */
  city?: string;
  /** Source of the lead the client was converted from; "__none__" = no lead. */
  source?: string;
  familyId?: string;
};

export type BookScope =
  | { kind: "rm"; userId: string; filter?: ClientFilter }
  | {
      kind: "branch";
      branchId: string;
      /** Narrow the branch view to one RM's clients and work within it. */
      rmId?: string | null;
      filter?: ClientFilter;
    };

export type MyWindow = {
  /** Whose book. Never "all" — the firm-wide cockpit has its own loaders. */
  scope: BookScope;
  /**
   * The PEOPLE whose work counts as this book's staff facts, resolved once by
   * the page: [the user] for a personal book, everyone in the branch for a
   * branch book. Kept as ids rather than a subquery so the SAME list builds
   * both the SQL and the drill-down links (`?assignee=a,b,c`) — a list page
   * then shows exactly the rows the count was taken over.
   */
  staff: string[];
  /**
   * The viewer's own desk at a firm that counts tasks shared with them as a
   * collaborator too (flag collaboratorTasksOnDashboard). Never set for a
   * branch book or for a team member's desk opened by someone else.
   */
  sharedTasks?: boolean;
  /** "My" / "Branch" for tile labels ("My AUM", "Branch AUM"); null when a
   *  director is looking at someone else's book and neither word is true. */
  possessive: string | null;
  /** Selected period, yyyy-mm-dd inclusive. */
  from: string;
  to: string;
  /** Previous CORRESPONDING period — 1–22 Aug against 1–22 Sep, not all of August. */
  prevFrom: string;
  prevTo: string;
  /** 1 April of the running FY. */
  fyStart: string;
  /** 'YYYY-YY', the key targets are stored under. */
  fiscalYear: string;
  /** 0..1 through the FY — 50% of target in September is on pace. */
  fyPace: number;
  /** Today, local. Action-centre queries are "today", never "the period". */
  today: string;
};

/** Firm switch: the viewer's own desk counts collaborator tasks (Shah Financial). */
export const SHARED_DASHBOARD_TASKS_FLAG = "collaboratorTasksOnDashboard";

/** Number, or 0. Postgres hands back numerics as strings. */
export const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Number, or null — for figures where absent and zero are different answers. */
export const numOrNull = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** `alias.column`, with the alias reduced to identifier characters. */
function col(alias: string | undefined, column: string): SQL {
  const a = (alias ?? "").replace(/[^a-zA-Z0-9_]/g, "");
  return sql.raw(a ? `${a}.${column}` : column);
}

/**
 * The client spine predicate. `status <> 'closed'` and `merged_into_id IS NULL`
 * match what the firm pulse counts, so a figure here and the same figure on the
 * firm cockpit differ only by the book — which is the point of switching.
 */
function spine(scope: BookScope, alias?: string, records = false): SQL {
  // Live = lib/metrics aliveClient: not deleted, not merged, not closed
  // (`exited` is the legacy spelling of closed). A RECORD is any client not
  // deleted or merged, whatever its status.
  const alive = records
    ? sql`${col(alias, "deleted_at")} IS NULL
             AND ${col(alias, "merged_into_id")} IS NULL`
    : sql`${col(alias, "deleted_at")} IS NULL
             AND ${col(alias, "merged_into_id")} IS NULL
             AND ${col(alias, "status")} NOT IN ('closed', 'exited')`;
  const f = filterSql(scope.filter, alias);
  if (scope.kind === "rm") {
    return sql`${col(alias, "rm_id")} = ${scope.userId}::uuid AND ${alive}${f}`;
  }
  const oneRm = scope.rmId ? sql` AND ${col(alias, "rm_id")} = ${scope.rmId}::uuid` : sql``;
  return sql`${col(alias, "branch_id")} = ${scope.branchId}::uuid${oneRm} AND ${alive}${f}`;
}

/** The client filters as extra AND terms (empty when none is set). */
function filterSql(f: ClientFilter | undefined, alias?: string): SQL {
  if (!f) return sql``;
  const parts = clientFilterTerms(f, alias);
  return parts.length ? sql` AND ${sql.join(parts, sql` AND `)}` : sql``;
}

/** The client filters as one condition on an investors alias — what a list page applies. */
export function clientFilterWhere(f: ClientFilter, alias: string): SQL {
  const parts = clientFilterTerms(f, alias);
  return parts.length ? sql`(${sql.join(parts, sql` AND `)})` : sql`TRUE`;
}

function clientFilterTerms(f: ClientFilter, alias?: string): SQL[] {
  const parts: SQL[] = [];
  const id = col(alias, "id");
  const cats = (f.categories ?? []).map((c) => c.toUpperCase());
  if (cats.length) {
    const named = cats.filter((c) => c !== "NONE");
    const terms: SQL[] = [];
    if (named.length) {
      terms.push(sql`upper(btrim(COALESCE(${col(alias, "client_category")}, ''))) IN (${sql.join(named.map((c) => sql`${c}`), sql`, `)})`);
    }
    if (named.length !== cats.length) {
      terms.push(sql`btrim(COALESCE(${col(alias, "client_category")}, '')) = ''`);
    }
    parts.push(sql`(${sql.join(terms, sql` OR `)})`);
  }
  // The id is compared OUTSIDE each subquery (`id IN (SELECT …)`), never
  // inside it: an unqualified `id` inside `SELECT … FROM families` binds to
  // families.id, and callers use this spine both with and without an alias.
  const heads = sql`(SELECT primary_investor_id FROM families WHERE primary_investor_id IS NOT NULL)`;
  if (f.type === "head") {
    parts.push(sql`${id} IN ${heads}`);
  } else if (f.type === "member") {
    parts.push(sql`(${col(alias, "family_id")} IS NOT NULL AND ${id} NOT IN ${heads})`);
  } else if (f.type === "individual") {
    parts.push(sql`${col(alias, "family_id")} IS NULL`);
  }
  if (f.cohort) {
    // A client with no onboarding date was here before anyone recorded one.
    const on = onboardedDateSql(alias ?? "");
    parts.push(f.cohort.kind === "new"
      ? sql`${on} >= ${f.cohort.since}::date`
      : sql`(${on} IS NULL OR ${on} < ${f.cohort.since}::date)`);
  }
  if (f.activity === "active") parts.push(sql`${col(alias, "status")} IN ('active', 'redemption_risk')`);
  else if (f.activity === "inactive") parts.push(sql`${col(alias, "status")} NOT IN ('active', 'redemption_risk')`);
  if (f.city) {
    parts.push(sql`lower(btrim(COALESCE(${col(alias, "address")}->>'city', ''))) = lower(btrim(${f.city}))`);
  }
  if (f.source) {
    parts.push(f.source === "__none__"
      ? sql`${id} NOT IN (SELECT converted_investor_id FROM leads WHERE converted_investor_id IS NOT NULL)`
      : sql`${id} IN (SELECT converted_investor_id FROM leads
                       WHERE converted_investor_id IS NOT NULL
                         AND source IN (${sql.join(expandLeadSources([f.source]).map((x) => sql`${x}`), sql`, `)}))`);
  }
  if (f.familyId) parts.push(sql`${col(alias, "family_id")} = ${f.familyId}::uuid`);
  return parts;
}

/**
 * The client filters as URL params (`cf_*`), so a list opened from a filtered
 * desk shows the filtered rows. Written and read here only; the lists apply
 * them through lib/metrics/list-scope.ts and the Clients list's own helper.
 */
export function clientFilterParams(f: ClientFilter | undefined): Record<string, string> {
  if (!f) return {};
  const out: Record<string, string> = {};
  if (f.categories?.length) out.cf_cat = f.categories.join(",");
  if (f.type) out.cf_type = f.type;
  if (f.cohort) out.cf_onb = `${f.cohort.kind}:${f.cohort.since}`;
  if (f.activity) out.cf_status = f.activity;
  if (f.city) out.cf_city = f.city;
  if (f.source) out.cf_src = f.source;
  if (f.familyId) out.cf_fam = f.familyId;
  return out;
}

export function clientFilterFromParams(sp: Record<string, string | undefined>): ClientFilter | undefined {
  const s = (k: string) => (typeof sp[k] === "string" ? sp[k]!.trim() : "");
  const f: ClientFilter = {};
  const cats = s("cf_cat").split(",").filter((c) => ["A", "B", "C", "D", "none"].includes(c));
  if (cats.length) f.categories = cats;
  if (["head", "member", "individual"].includes(s("cf_type"))) f.type = s("cf_type") as ClientFilter["type"];
  const onb = /^(new|existing):(\d{4}-\d{2}-\d{2})$/.exec(s("cf_onb"));
  if (onb) f.cohort = { kind: onb[1] as "new" | "existing", since: onb[2] };
  if (s("cf_status") === "active" || s("cf_status") === "inactive") f.activity = s("cf_status") as "active" | "inactive";
  if (s("cf_city") && s("cf_city").length <= 80) f.city = s("cf_city");
  if (s("cf_src") && s("cf_src").length <= 60) f.source = s("cf_src");
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s("cf_fam"))) f.familyId = s("cf_fam");
  return Object.keys(f).length ? f : undefined;
}

/**
 * The book's SIP book: the monthly equivalent of the active SIPs of its
 * clients, from the SIP rows — the same figure as lib/metrics getSipBook, not
 * the cached column on the client.
 */
export function sipBookSql(scope: BookScope): SQL {
  return sql`(SELECT COALESCE(SUM(${sipMonthlySql("bs")}), 0) FROM sips bs
     WHERE bs.status = 'active' AND bs.investor_id IN ${clientIds(scope)})`;
}

/** True when any client filter narrows the book. */
export function hasClientFilter(scope: BookScope): boolean {
  const f = scope.filter;
  return !!f && !!((f.categories?.length ?? 0) || f.type || f.cohort || f.activity || f.city || f.source || f.familyId);
}

/** The book's clients, as a subquery: `investor_id IN ${clientIds(scope)}`. */
export function clientIds(scope: BookScope): SQL {
  return sql`(SELECT id FROM investors WHERE ${spine(scope)})`;
}

/** The spine inline, for a query already selecting FROM investors. */
export function clientsWhere(scope: BookScope): SQL {
  return spine(scope);
}

/**
 * The spine against an aliased investors table. Needed the moment the query
 * joins anything else with a `status` or `rm_id` column — insurance_policies has
 * both, and Postgres rejects the ambiguity rather than guessing.
 */
export function clientsWhereOn(alias: string, scope: BookScope): SQL {
  return spine(scope, alias);
}

/**
 * The book's client RECORDS against an investors alias — status not
 * considered — for facts that stay true after a client leaves. New clients
 * use it: a client onboarded in April and closed in August was still won in
 * April (lib/metrics/new-clients.ts).
 */
export function clientRecordsWhereOn(alias: string, scope: BookScope): SQL {
  return spine(scope, alias, true);
}

/**
 * New clients: onboarded in the period by India date — the ONE definition
 * (lib/metrics/new-clients.ts), never created_at: an import creates hundreds
 * of records in an afternoon and none of them is a new client.
 */
export { onboardedDateSql, onboardedInSql } from "@/lib/metrics/new-clients";

/**
 * The client a task is about, as an expression over a `tasks` alias.
 *
 * A task carries two client links and many rows fill only one: the task form,
 * meeting follow-ups and SIP defence write `related_investor_id`; SIP
 * rejections, onboarding, documents and the harvest actions write the generic
 * `subject_type = 'investor'` / `subject_id` pair. Reading one column alone
 * silently detaches every task the other paths raised — a rejection
 * follow-up then reads "no client linked" and a redemption looks unfollowed.
 */
export function taskInvestor(alias: string): SQL {
  const a = col(alias, "related_investor_id");
  return sql`COALESCE(${a}, CASE WHEN ${col(alias, "subject_type")} = 'investor' THEN ${col(alias, "subject_id")} END)`;
}

/** The lead a task is about — the same two links, for leads. */
export function taskLead(alias: string): SQL {
  const a = col(alias, "related_lead_id");
  return sql`COALESCE(${a}, CASE WHEN ${col(alias, "subject_type")} = 'lead' THEN ${col(alias, "subject_id")} END)`;
}

/**
 * "This task is about that client", written as an OR of the two links so the
 * index on each column can serve it — the COALESCE form above cannot use
 * either, which matters inside a correlated subquery run once per client.
 */
export function taskIsAbout(alias: string, investor: SQL): SQL {
  return sql`(${col(alias, "related_investor_id")} = ${investor}
              OR (${col(alias, "subject_type")} = 'investor' AND ${col(alias, "subject_id")} = ${investor}))`;
}

/** `column` belongs to one of the book's people. */
export function staffMatch(column: string, w: MyWindow, alias?: string): SQL {
  const c = col(alias, column);
  if (w.staff.length === 0) return sql`FALSE`;
  if (w.staff.length === 1) return sql`${c} = ${w.staff[0]}::uuid`;
  return sql`${c} IN (${sql.join(w.staff.map((id) => sql`${id}::uuid`), sql`, `)})`;
}

/**
 * A task that counts for the book: assigned to one of its people — and, on a
 * desk with `sharedTasks`, shared with that person as a collaborator. `alias`
 * names the tasks table. Every task figure on the personal desk uses this.
 */
export function taskStaffMatch(w: MyWindow, alias = "tasks"): SQL {
  const assigned = staffMatch("assignee_id", w, alias);
  if (!w.sharedTasks || w.scope.kind !== "rm") return assigned;
  return sql`(${assigned} OR ${collaboratorSql(w.scope.userId, alias)})`;
}

/**
 * The Tasks list showing what those figures count. The `assignee=` filter leaves
 * collaborators out, so a desk with `sharedTasks` opens "Assigned to me".
 */
export function myTasksHref(w: MyWindow, extra = ""): string {
  const who = w.sharedTasks ? "view=assigned_to_me" : `assignee=${staffParam(w)}`;
  return `/dashboard/tasks?${who}${extra ? `&${extra}` : ""}`;
}

/**
 * Leads that belong to the book. A person's leads are the ones they own. A
 * branch's leads are the ones captured in it, plus — where the capture branch
 * was never recorded — the ones its people own.
 */
export function leadsMatch(w: MyWindow, alias?: string): SQL {
  const s = w.scope;
  if (s.kind === "rm") return sql`${col(alias, "owner_id")} = ${s.userId}::uuid`;
  if (s.rmId) return sql`${col(alias, "owner_id")} = ${s.rmId}::uuid`;
  return sql`(${col(alias, "branch_id")} = ${s.branchId}::uuid
              OR (${col(alias, "branch_id")} IS NULL AND ${staffMatch("owner_id", w, alias)}))`;
}

/**
 * Insurance premium BOOKED by the book: issued policies whose business owner
 * (the seller when they sell, else the client's RM) or whose client's branch
 * is this book — the Owner and Insurance dashboards' own rule
 * (lib/insurance/book.ts), so one policy never counts on one and not the other.
 */
export function premiumMatch(w: MyWindow, alias?: string): SQL {
  const s = w.scope;
  const person = bookPerson(s);
  const parts: SQL[] = [
    // The firm, looked up once, so the tenant index is used.
    s.kind === "rm"
      ? sql`p.tenant_id = (SELECT tenant_id FROM users WHERE id = ${s.userId}::uuid)`
      : sql`p.tenant_id = (SELECT tenant_id FROM branches WHERE id = ${s.branchId}::uuid)`,
    sql`(i.id IS NULL OR i.deleted_at IS NULL)`,
    sql`p.status NOT IN (${inList(STATUS_ISSUED_EXCLUDED)})`,
  ];
  if (person) parts.push(sql`${ownerSql("p", "i", "su")} = ${person}::uuid`);
  if (s.kind === "branch") parts.push(sql`${branchSql("p", "i")} = ${s.branchId}::uuid`);
  if (s.filter && hasClientFilter(s)) parts.push(sql`i.id IS NOT NULL AND ${clientFilterWhere(s.filter, "i")}`);
  return sql`${col(alias, "id")} IN (SELECT p.id FROM ${POLICY_FROM} WHERE ${sql.join(parts, sql` AND `)})`;
}

/** The day a policy was booked, as every insurance figure dates it. */
export const POLICY_BOOKED_ON = "COALESCE(risk_cover_start_date, policy_start_date)";
/** In force: a claim moves a policy off 'active', not out of cover. */
export const IN_FORCE = sql.raw(STATUS_IN_FORCE.map((s) => `'${s}'`).join(", "));
export const IN_FORCE_PARAM = `status=${STATUS_IN_FORCE.join(",")}`;

/** The single person a book belongs to, when it belongs to one. */
export function bookPerson(scope: BookScope): string | null {
  return scope.kind === "rm" ? scope.userId : scope.rmId ?? null;
}

/**
 * Recorded balance history for the book — see migrations 0217 (rm_snapshots)
 * and 0218 (branch_snapshots). A person's history, or one RM inside a branch,
 * reads the RM rows; a whole branch reads the branch rows. Returns the FROM
 * clause with its predicate, e.g. `rm_snapshots WHERE rm_id = …`.
 */
export function snapshotSource(scope: BookScope): SQL {
  // The history is recorded for a whole book. A filtered one has none — nor
  // does one RM's part of a branch, whose rows are the RM's whole book — so
  // the comparison is "—" rather than a slice against the whole.
  if (hasClientFilter(scope) || (scope.kind === "branch" && scope.rmId)) return sql`rm_snapshots WHERE FALSE`;
  const person = bookPerson(scope);
  if (person) return sql`rm_snapshots WHERE rm_id = ${person}::uuid`;
  return sql`branch_snapshots WHERE branch_id = ${(scope as { branchId: string }).branchId}::uuid`;
}

/* ─────────────────────────────── targets ─────────────────────────────── */

/**
 * The metrics a dashboard can hold a book to, under ONE name each.
 *
 * Targets are stored in two tables with two vocabularies — per person in
 * `kra_targets` (the Team Scorecard's keys), per branch in `annual_targets`
 * (the branch-target settings' keys). The first version of the personal
 * cockpit read the one money target a person had (`mf_business`) and held the
 * SIP book, net new SIP AND net business against it — three different actuals
 * scored against one number. Each metric now maps to its own key, and a metric
 * with no key in a table simply has no target there ("Not set").
 */
export type TargetKey =
  | "aum" | "sip_book" | "net_sip" | "net_business"
  | "new_clients" | "meetings" | "reviews" | "insurance";

const PERSON_KEY: Record<TargetKey, string> = {
  aum: "aum",
  sip_book: "sip_book",
  net_sip: "net_sip",
  net_business: "mf_business",
  new_clients: "new_clients",
  meetings: "meetings",
  reviews: "reviews",
  insurance: "insurance_business",
};

const BRANCH_KEY: Record<TargetKey, string> = {
  aum: "aum",
  // The stored key predates the label: branch-target settings call it
  // "SIP book" and the director's scoreboard compares it with the SIP book.
  sip_book: "sip_book_addition",
  net_sip: "net_sip",
  net_business: "net_business",
  new_clients: "new_clients",
  meetings: "meetings",
  reviews: "reviews",
  insurance: "insurance_business",
};

type Tx = Parameters<Parameters<typeof import("@/db/client").withTenant>[1]>[0];

/** FY targets for the book. `null` = not set — never a target of zero. */
export async function loadBookTargets(
  tx: Tx, w: MyWindow,
): Promise<(key: TargetKey) => number | null> {
  const person = bookPerson(w.scope);
  const values = new Map<string, number>();
  if (person) {
    const rows = (await tx.execute(sql`
      SELECT metric_key, annual_target::numeric AS v FROM kra_targets
       WHERE user_id = ${person}::uuid AND fiscal_year = ${w.fiscalYear}
    `)).rows as Array<{ metric_key: string; v: string }>;
    for (const r of rows) values.set(r.metric_key, num(r.v));
    return (key) => {
      const v = values.get(PERSON_KEY[key]);
      return v && v > 0 ? v : null;
    };
  }
  const branchId = (w.scope as { branchId: string }).branchId;
  const rows = (await tx.execute(sql`
    SELECT metric_key, target_value::numeric AS v FROM annual_targets
     WHERE scope_type = 'branch' AND scope_id = ${branchId}::uuid
       AND fiscal_year = ${w.fiscalYear}
  `)).rows as Array<{ metric_key: string; v: string }>;
  for (const r of rows) values.set(r.metric_key, num(r.v));
  return (key) => {
    const v = values.get(BRANCH_KEY[key]);
    return v && v > 0 ? v : null;
  };
}

/**
 * Drill-down params that narrow a list page to this book's people, using
 * filters those pages already read (grep them for `sp.<param>` before adding
 * one): tasks `assignee=`, meetings `rm=`, leads `owner=` — all comma lists of
 * user ids.
 */
export function staffParam(w: MyWindow): string {
  return w.staff.join(",");
}

/**
 * The query string that opens a CLIENT list on exactly this book, so a count
 * and the list behind it are taken over the same rows: `rm=<id>` for a person
 * (never `mine=1` — a team lead opening a member's desk would get their own
 * list), `branch=<id>` (plus `rm=<id>` when narrowed to one RM) for a branch,
 * and the desk's client filters. The list pages read all of them.
 * A filter only ever NARROWS — the viewer's own access scope still applies on
 * top, so a link can never show more than the viewer may see.
 */
export function clientListQs(scope: BookScope): string {
  return bookQs(scope);
}

/** `path?<this book>[&extra]` for a list that takes rm / branch and the client filters. */
export function bookHref(scope: BookScope, path: string, extra = ""): string {
  return `${path}?${bookQs(scope)}${extra ? `&${extra}` : ""}`;
}

/** The insurance register on this book's CLIENTS (crm / cbranch: the client's RM and branch). */
export function policiesHref(scope: BookScope, extra = ""): string {
  return `/dashboard/insurance?${bookQs(scope, { rm: "crm", branch: "cbranch" })}${extra ? `&${extra}` : ""}`;
}

function bookQs(scope: BookScope, keys = { rm: "rm", branch: "branch" }): string {
  const p = new URLSearchParams();
  if (scope.kind === "branch") p.set(keys.branch, scope.branchId);
  const person = scope.kind === "rm" ? scope.userId : scope.rmId;
  if (person) p.set(keys.rm, person);
  for (const [k, v] of Object.entries(clientFilterParams(scope.filter))) p.set(k, v);
  return p.toString();
}

/** `/dashboard/investors?<this book>[&extra]` — live clients, as the counts are. */
export function clientsHref(scope: BookScope, extra?: string): string {
  return bookHref(scope, "/dashboard/investors", `alive=1${extra ? `&${extra}` : ""}`);
}

/** Clients onboarded between two dates — every client record, as the New clients figure counts. */
export function newClientsHref(scope: BookScope, from: string, to: string): string {
  return bookHref(scope, "/dashboard/investors", `onboarded_from=${from}&onboarded_to=${to}`);
}

/** The LEADS list on this book — the leads page reads `mine`, `owner` and `branch`. */
export function leadsHref(scope: BookScope, extra?: string): string {
  const qs = scope.kind === "rm" ? `owner=${scope.userId}` : scope.rmId ? `owner=${scope.rmId}` : `branch=${scope.branchId}`;
  return `/dashboard/leads?${qs}${extra ? `&${extra}` : ""}`;
}

/** The Service Requests list's statuses that are waiting on us (lib/metrics SR_OPEN_ON_US). */
export const SR_WITH_US = "status=open,in_progress,escalated";

export type Delta = {
  abs: number;
  /** Fraction, e.g. -0.0053. Null when the base was 0 — not "-100%". */
  pct: number | null;
} | null;

export function delta(current: number, previous: number | null | undefined): Delta {
  if (previous == null || !Number.isFinite(previous)) return null;
  const abs = current - previous;
  return { abs, pct: previous === 0 ? null : abs / previous };
}

/**
 * Constant lists as a literal IN clause. Safe because the inputs are
 * module-level constants, never user input — the quote strip is belt and
 * braces, not the defence.
 */
export const asInList = (xs: readonly string[]) =>
  sql.raw(xs.map((x) => `'${x.replace(/'/g, "")}'`).join(", "));

/**
 * Gross investment excludes SWITCH and STP. The RTA parser collapses both legs
 * of a switch into one row and reads direction off it, so every leg arrives as
 * an inflow — on one production book that was ₹39.56 Cr of "fresh investment"
 * that was the same money moving between schemes. See GROSS_TYPES in
 * src/lib/metrics/business.ts, the one definition.
 */
export { GROSS_TYPES, REDEMPTION_TYPES } from "@/lib/metrics/business";

/**
 * A SIP STOP is the RTA's own stop or pause event in the ledger, dated by its
 * `order_date` — the same definition the firm pulse and the director's branch
 * and RM scoreboards use, so a stop counts identically on all three dashboards.
 *
 * The first version of the personal cockpit read the SIP register instead:
 * `status = 'stopped'` with `updated_at` inside the period. `updated_at` moves
 * on ANY edit, so a SIP stopped last year whose remarks were tidied this month
 * counted as stopped this month — and a `rejected` mandate (a bounced debit,
 * which has its own exception queue) counted as a stop as well.
 *
 * The trade-off, stated once: a feed that never carries stop events shows no
 * stops. The register's stopped SIPs are still listed on the SIPs page.
 */
export { SIP_STOP_TYPES } from "@/lib/metrics/business";

/**
 * Service-request statuses, split by WHO the ball is with.
 *
 * `escalated` was missing from the firm-wide query's open set, which quietly
 * dropped the most urgent tickets out of the open count. `waiting_customer` is
 * genuinely open but not on us, so it is counted separately rather than folded
 * into either side — an RM chasing their own queue should not be charged for
 * the three days a client took to send a PAN copy.
 */
export { SR_OPEN_ON_US, SR_WAITING_CLIENT, SR_CLOSED } from "@/lib/metrics/service";

/** Task statuses that still need doing. `done` is not one of them — see below. */
export { TASK_OPEN } from "@/lib/metrics/tasks";
/** The completed value is `completed`. There is no `done`; filtering on it
 *  silently counts every finished task as still open. */
export { TASK_DEAD } from "@/lib/metrics/tasks";

/** Meeting statuses that mean the meeting still lies ahead. */
export const MEETING_UPCOMING = ["scheduled", "confirmed"] as const;

/**
 * FINANCIAL task types — the ones where money actually moves.
 *
 * The brief asks for tasks split financial / non-financial, which in an Indian
 * MFD office is a real operational distinction with its own urgency: a financial
 * transaction hits the RTA and the client's money, a non-financial one (NFT)
 * changes a record — bank, nominee, address, KYC, contact details.
 *
 * `tasks.department` cannot carry this. It says WHO does the work, not WHAT
 * the work is, so a nominee update and a redemption both sit under
 * `back_office`. `tasks.type` is the column that knows, so the split is a
 * list of types and everything not on it is non-financial. Listing the
 * financial side rather than the other way round is deliberate: a new type
 * nobody has classified should default to the side with the gentler pace, not
 * be quietly promoted into the money queue.
 */
export const FINANCIAL_TASK_TYPES = [
  "sip_retry", "sip_registration", "sip_stop", "mandate_renewal", "mandate_create",
  "transaction", "purchase", "lumpsum", "redemption", "switch", "stp", "swp",
  // The New task form's financial requests (lib/tasks/request-types.ts), and
  // the bare "financial" the form used to save — every task created as
  // "Financial" before 2026-10-01 carries it and was counted as non-financial.
  // SIP rejection follow-ups were already financial on the Operations
  // Dashboard (KIND sip_rejection); now they are here too.
  "financial", "additional_purchase", "sip_modification", "sip_rejection_followup", "pms", "aif",
  // A firm's own financial requests (extraFinancialRequests).
  "fn_equity_purchase", "fn_liquid_purchase", "fn_liquid_to_equity", "fn_sip_rejection_purchase", "fn_daily_sip",
  "fn_sip_pause", "fn_equity_redemption", "fn_liquid_redemption", "fn_sif", "fn_sif_redemption",
  // A request table whose rows are different requests, one of them moving
  // money (lib/tasks/request-lines, flag taskRequestTable).
  "multi_financial",
] as const;

/**
 * Lead stages that mean the lead is FINISHED — won or lost — and so must not
 * appear in any open queue.
 *
 * `converted_investor_id IS NOT NULL` is the cleanest signal, but it is not the
 * only one: a lead can be moved to a won stage by hand without the conversion
 * ever being wired to an investor record. Checking only the id put a lead the
 * funnel was counting as "Client onboarded" back into "Follow-ups due" and into
 * the stale-lead queue on the same screen — the same row reported as both
 * finished and neglected.
 */
// rta_processed: the physical route's first investment, as transaction_successful is the exchange one.
export const LEAD_WON_STAGES = ["converted", "won_lead", "transaction_successful", "rta_processed"] as const;
export const LEAD_DEAD_STAGES = [
  "lost", "not_interested", "not_qualified", "cold",
  "mandate_reject", "mandate_rejected", "transaction_failed",
] as const;
export const LEAD_CLOSED_STAGES = [...LEAD_WON_STAGES, ...LEAD_DEAD_STAGES] as const;

/**
 * Proposal statuses. `converted` does not exist — a proposal the client took is
 * `accepted`, `partially_approved` or `executed`. Inventing the value costs a
 * silent zero on every conversion figure.
 */
export const PROPOSAL_WON = ["accepted", "partially_approved", "executed"] as const;
// `changes_requested` is open work — the client answered "change it" and the
// RM owes them a revised version. `superseded` is in none of these sets: it is
// an older version of a proposal that is counted through its latest version.
export const PROPOSAL_LIVE = ["sent", "viewed", "ready", "changes_requested"] as const;
export const PROPOSAL_LOST = ["rejected", "expired"] as const;

/**
 * A numeric cast that survives junk. Several money-ish columns are TEXT in
 * this schema (`leads.intended_amount`, `leads.aum_potential`) because they
 * arrive from imports and web forms, so a plain `::numeric` throws on the one
 * row somebody typed "5 lakh" into and takes the whole dashboard with it.
 */
export function safeNumeric(expr: SQL): SQL {
  return sql`NULLIF(regexp_replace(${expr}::text, '[^0-9.-]', '', 'g'), '')::numeric`;
}
