/**
 * Sends the insurance mails and alerts that are due, for a firm with the switch
 * "insuranceMails" on. Run by the reminder scanner every few minutes.
 *
 * Each one is written to insurance_mail_log BEFORE it goes, in its own
 * transaction, so a crash or a second worker can never send it twice. Nothing
 * from before a mail was switched on is picked up. Records brought in from the
 * old CRM (details.wcaId) get renewal mails, but never "registered" ones: the
 * client already had those.
 */

import { sql, type SQL } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { loadTenantLicense } from "@/lib/auth/license";
import { dispatch } from "@/lib/comms/pipeline";
import { resolveEmailSender } from "@/lib/comms/sender";
import { formatDate, formatMoney } from "@/lib/format";
import { createNotification } from "@/lib/notifications/create";
import { CLAIM_OPEN, CLAIM_SETTLED, inList, lineSql, ownerSql, policyTypeLabel, STATUS_IN_FORCE } from "../book";
import { AFTER } from "../issuance/scan";
import { startingType, typeLabel } from "../rfq/core";
import { splitEmails } from "../rfq/input";
import { addDays, istToday, RENEWABLE_TYPES } from "../rfq/renewal-core";
import { claimMark, endsTrip, ISSUED_WITHIN_DAYS, mailHours, MAILS_FLAG, PAPERS_EVERY_DAYS, PAPERS_TIMES, papersOf, RENEWAL_LEAD_DAYS, senderFor, SETTLE_MINUTES, startsTrip, type MailSettings } from "./core";
import { loadSettings, loadSwitches } from "./service";

const SYS = { roles: ["system"] };
/** Mails of one kind in one run; the rest go in the next. */
const PER_RUN = 20;
const BELLS_PER_RUN = 200;

type Row = Record<string, any>;
type Due = { entityType: "policy" | "claim" | "quote" | "opportunity"; entityId: string; stamp: string; /** Left out for a mail to an insurer. */ investorId?: string; to: string; cc?: string[]; line: string; ownerId: string | null; variables: Record<string, string> };

const said = (v: unknown, or = "Not given") => (v == null || String(v).trim() === "" ? or : String(v).trim());
const notLogged = (tenantId: string, key: string, id: SQL, stamp: SQL) =>
  sql`NOT EXISTS (SELECT 1 FROM insurance_mail_log g WHERE g.tenant_id = ${tenantId}::uuid AND g.key = ${key} AND g.entity_id = ${id} AND g.stamp = ${stamp})`;
/** The day a mail was switched on, in India. */
const sinceDay = (since: Date) => sql`(${since.toISOString()}::timestamptz AT TIME ZONE 'Asia/Kolkata')::date`;

/** Yearly general policies in force, with the client and the person looking after them. */
const POLICIES = sql`insurance_policies p
  JOIN investors i ON i.id = p.investor_id AND i.tenant_id = p.tenant_id AND i.deleted_at IS NULL AND i.date_of_demise IS NULL
  LEFT JOIN users su ON su.id = p.sold_by_user_id
  LEFT JOIN users ow ON ow.id = ${ownerSql("p", "i", "su")} AND ow.status = 'active' AND ow.deleted_at IS NULL`;
const toRenew = (tenantId: string) => sql`p.tenant_id = ${tenantId}::uuid AND p.status IN (${inList(STATUS_IN_FORCE)}) AND p.policy_type IN (${inList(RENEWABLE_TYPES)})
  AND COALESCE(p.premium_frequency, 'annual') = 'annual' AND p.renews_here`;
const CLAIMS = sql`insurance_claims c
  JOIN investors i ON i.id = c.investor_id AND i.tenant_id = c.tenant_id AND i.deleted_at IS NULL AND i.date_of_demise IS NULL
  LEFT JOIN insurance_policies p ON p.id = c.policy_id AND p.tenant_id = c.tenant_id
  LEFT JOIN users ow ON ow.id = COALESCE(c.rm_id, i.rm_id) AND ow.status = 'active' AND ow.deleted_at IS NULL`;
const CLAIM_NO = sql`COALESCE(NULLIF(btrim(c.details->>'claimNo'), ''), NULLIF(btrim(c.details->>'intimationNo'), ''))`;

async function renewalsDue(tx: Tx, tenantId: string, since: Date): Promise<Due[]> {
  const today = istToday(), due = sql`p.next_premium_due_date`;
  const rows = (await tx.execute(sql`
    SELECT p.id, p.investor_id, p.policy_number, p.insurer, p.policy_type, ${due}::text AS due, i.name AS client, i.email, ${lineSql("p")} AS line, ow.id AS owner_id
      FROM ${POLICIES}
     WHERE ${toRenew(tenantId)} AND ${due} BETWEEN ${today}::date AND ${today}::date + ${RENEWAL_LEAD_DAYS}::int
       AND ${due} - ${RENEWAL_LEAD_DAYS}::int >= ${sinceDay(since)} AND i.email LIKE '%_@_%'
       -- The client already has the renewal quotes in front of them.
       AND NOT EXISTS (SELECT 1 FROM insurance_rfqs r WHERE r.tenant_id = p.tenant_id AND r.renewal_of = p.id AND r.renewal_due_on = ${due} AND r.shared_at IS NOT NULL)
       AND ${notLogged(tenantId, "ins_renewal_due", sql`p.id`, sql`${due}::text`)}
     ORDER BY ${due}, p.id LIMIT ${PER_RUN}::int`)).rows as Row[];
  return rows.map((r) => ({
    entityType: "policy", entityId: r.id, stamp: r.due, investorId: r.investor_id, to: r.email, line: r.line, ownerId: r.owner_id,
    variables: { client_name: r.client, policy_number: said(r.policy_number, ""), insurer: said(r.insurer, "the insurer"), product: policyTypeLabel(r.policy_type), expiry: formatDate(r.due) },
  }));
}

/**
 * Entered by a person on the policy form, begun lately and placed through this
 * firm. A policy that came out of an opportunity is left out: that client had
 * the policy mail from there.
 */
async function policiesIssued(tx: Tx, tenantId: string, since: Date): Promise<Due[]> {
  const from = sql`COALESCE(p.risk_cover_start_date, p.policy_start_date)`;
  const rows = (await tx.execute(sql`
    SELECT p.id, p.investor_id, p.policy_number, p.insurer, p.policy_type, p.plan_name, ${from}::text AS starts, i.name AS client, i.email, ${lineSql("p")} AS line, ow.id AS owner_id
      FROM ${POLICIES}
     WHERE p.tenant_id = ${tenantId}::uuid AND p.status = 'active' AND NULLIF(btrim(p.policy_number), '') IS NOT NULL AND i.email LIKE '%_@_%'
       AND p.created_at >= ${since.toISOString()}::timestamptz AND p.updated_at < now() - make_interval(mins => ${SETTLE_MINUTES}::int)
       AND ${from} >= ${istToday()}::date - ${ISSUED_WITHIN_DAYS}::int
       AND lower(btrim(COALESCE(p.details->>'withUs', ''))) NOT IN ('no', 'false') AND NOT (COALESCE(p.details, '{}'::jsonb) ?| ARRAY['wcaId', 'zohoId', 'opportunityId'])
       AND EXISTS (SELECT 1 FROM audit_log a WHERE a.tenant_id = p.tenant_id AND a.entity_type = 'insurance_policy' AND a.entity_id = p.id AND a.action = 'insurance.create')
       AND ${notLogged(tenantId, "ins_policy_issued", sql`p.id`, sql`''`)}
     ORDER BY p.created_at, p.id LIMIT ${PER_RUN}::int`)).rows as Row[];
  return rows.map((r) => ({
    entityType: "policy", entityId: r.id, stamp: "", investorId: r.investor_id, to: r.email, line: r.line, ownerId: r.owner_id,
    variables: { client_name: r.client, policy_number: said(r.policy_number), insurer: said(r.insurer, "the insurer"), product: policyTypeLabel(r.policy_type), plan: said(r.plan_name), starts_on: formatDate(r.starts) },
  }));
}

/** `more` adds columns; `stamp` is what the mail is about, where one claim can get it more than once. */
async function claimRows(tx: Tx, tenantId: string, key: string, cond: SQL, more: SQL = sql``, stamp: SQL = sql`''`): Promise<Row[]> {
  return (await tx.execute(sql`
    SELECT c.id, c.investor_id, ${CLAIM_NO} AS claim_no, COALESCE(NULLIF(btrim(c.policy_number), ''), p.policy_number) AS policy_number, COALESCE(NULLIF(btrim(c.insurer), ''), p.insurer) AS insurer,
           COALESCE(c.intimation_date, (c.created_at AT TIME ZONE 'Asia/Kolkata')::date)::text AS reported_on, c.settled_amount::float8 AS settled, c.settlement_date::text AS settled_on,
           i.name AS client, COALESCE(NULLIF(btrim(i.email), ''), c.email) AS email, CASE WHEN p.id IS NULL THEN 'unclassified' ELSE ${lineSql("p")} END AS line, ow.id AS owner_id${more}
      FROM ${CLAIMS}
     WHERE c.tenant_id = ${tenantId}::uuid AND COALESCE(NULLIF(btrim(i.email), ''), c.email) LIKE '%_@_%' AND ${cond} AND ${notLogged(tenantId, key, sql`c.id`, stamp)}
     ORDER BY c.created_at, c.id LIMIT ${PER_RUN}::int`)).rows as Row[];
}
const claimDue = (r: Row, variables: Record<string, string>, stamp = ""): Due => ({
  entityType: "claim", entityId: r.id, stamp, investorId: r.investor_id, to: r.email, line: r.line, ownerId: r.owner_id,
  variables: { client_name: r.client, claim_number: said(r.claim_no), policy_number: said(r.policy_number), insurer: said(r.insurer, "the insurer"), ...variables },
});

async function claimsRegistered(tx: Tx, tenantId: string, since: Date): Promise<Due[]> {
  const rows = await claimRows(tx, tenantId, "ins_claim_registered", sql`
    NOT (COALESCE(c.details, '{}'::jsonb) ? 'wcaId') AND c.created_at >= ${since.toISOString()}::timestamptz AND c.updated_at < now() - make_interval(mins => ${SETTLE_MINUTES}::int)
    AND c.claim_status IN (${inList(CLAIM_OPEN)}) AND ${CLAIM_NO} IS NOT NULL`);
  return rows.map((r) => claimDue(r, { reported_on: formatDate(r.reported_on) }));
}

/** Settled by a person here since the switch: the history says when, so an old claim edited today is not news. */
async function claimsSettled(tx: Tx, tenantId: string, since: Date): Promise<Due[]> {
  const settled = inList(CLAIM_SETTLED);
  const rows = await claimRows(tx, tenantId, "ins_claim_settled", sql`
    c.claim_status IN (${settled}) AND COALESCE(c.settled_amount, 0) > 0 AND EXISTS (
      SELECT 1 FROM audit_log a WHERE a.tenant_id = ${tenantId}::uuid AND a.entity_type = 'insurance_claim' AND a.entity_id = c.id AND a.action = 'insurance_claim.update'
         AND a.after->>'claimStatus' IN (${settled}) AND COALESCE(a.before->>'claimStatus', '') NOT IN (${settled})
         AND a.at >= ${since.toISOString()}::timestamptz AND a.at < now() - make_interval(mins => ${SETTLE_MINUTES}::int))`);
  return rows.map((r) => claimDue(r, { settled_amount: formatMoney(r.settled, { scale: "full" }), settled_on: r.settled_on ? formatDate(r.settled_on) : formatDate(istToday()) }));
}

/**
 * Papers a claim still needs, noted since the switch. The first goes at once,
 * unless they came with an insurer's query: the team tells the client of that
 * itself (claim-process), so the reminder follows it. A changed list starts
 * the count again.
 */
async function claimPapers(tx: Tx, tenantId: string, since: Date): Promise<Due[]> {
  const key = "ins_claim_papers", from = since.toISOString(), quiet = addDays(istToday(), -PAPERS_EVERY_DAYS);
  const papers = sql`btrim(COALESCE(c.details->>'pendingDocuments', ''))`, list = sql`substr(md5(${papers}), 1, 8)`;
  const sent = sql`SELECT count(*) FROM insurance_mail_log g WHERE g.tenant_id = ${tenantId}::uuid AND g.key = ${key} AND g.entity_id = c.id`;
  const round = sql`((${sent} AND g.stamp LIKE ${list} || ':%') + 1)`, stamp = sql`(${list} || ':' || ${round}::text)`;
  const rows = await claimRows(tx, tenantId, key, sql`
    c.claim_status IN (${inList(CLAIM_OPEN)}) AND ${papers} !~* '^(no|none|nil|na|n/a|-+|[.]+|0)?$' AND c.updated_at < now() - make_interval(mins => ${SETTLE_MINUTES}::int)
    AND ((c.created_at >= ${from}::timestamptz AND NOT (COALESCE(c.details, '{}'::jsonb) ? 'wcaId')) OR EXISTS (
      SELECT 1 FROM audit_log a WHERE a.tenant_id = ${tenantId}::uuid AND a.entity_type = 'insurance_claim' AND a.entity_id = c.id AND a.action = 'insurance_claim.update' AND a.at >= ${from}::timestamptz
         AND btrim(COALESCE(a.after->>'pendingDocuments', a.after->'details'->>'pendingDocuments', '')) = ${papers}))
    AND ${round} <= ${PAPERS_TIMES}::int
    AND (${sent} AND (g.created_at AT TIME ZONE 'Asia/Kolkata')::date > ${quiet}::date) = 0
    AND NOT EXISTS (SELECT 1 FROM insurance_claim_process pr, jsonb_array_elements(COALESCE(pr.process->'queries', '[]'::jsonb)) q
       WHERE pr.claim_id = c.id AND pr.tenant_id = c.tenant_id AND COALESCE(q->>'repliedAt', '') = '' AND left(GREATEST(q->>'at', COALESCE(q->>'toldAt', '')), 10) > ${quiet})`,
    sql`, ${papers} AS papers, ${stamp} AS stamp`, stamp);
  // One paper to a line; a line break in a value is kept in the mail.
  return rows.map((r) => claimDue(r, { documents: papersOf(r.papers).map((x) => `• ${x}`).join("\n") }, r.stamp));
}

/** Travel policies whose trip starts or ends now. The dates typed for the trip come first, else the policy's own. */
async function trips(tx: Tx, tenantId: string, key: string, since: Date): Promise<Due[]> {
  const today = istToday(), start = key === "ins_trip_start";
  const day = (field: string, own: SQL) => sql`COALESCE(CASE WHEN p.details->>${field}::text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN p.details->>${field}::text END, ${own}::text)`;
  const from = day("tripStart", sql`COALESCE(p.risk_cover_start_date, p.policy_start_date)`), to = day("tripEnd", sql`COALESCE(p.maturity_date, p.next_premium_due_date)`), on = start ? from : to;
  const rows = (await tx.execute(sql`
    SELECT p.id, p.investor_id, p.policy_number, p.insurer, ${from} AS start, ${to} AS "end", COALESCE(p.details->>'tripType', p.details->>'planVariant', '') AS type, (p.details->>'tripStart') IS NOT NULL AS typed,
           i.name AS client, i.email, ${lineSql("p")} AS line, ow.id AS owner_id
      FROM ${POLICIES}
     WHERE p.tenant_id = ${tenantId}::uuid AND p.policy_type = 'travel' AND p.status IN (${inList([...STATUS_IN_FORCE, ...(start ? [] : ["matured"])])}) AND COALESCE(btrim(p.policy_number), '') <> '' AND i.email LIKE '%_@_%'
       -- A day or two late still counts: the policy came in late, or the CRM was down.
       AND ${on} BETWEEN ${addDays(today, start ? 0 : -3)} AND ${addDays(today, start ? 1 : -1)} AND ${on} >= ${sinceDay(since)}::text AND ${notLogged(tenantId, key, sql`p.id`, on)}
     ORDER BY ${on}, p.id LIMIT ${BELLS_PER_RUN}::int`)).rows as Row[];
  return rows.filter((r) => (start ? startsTrip : endsTrip)({ start: r.start ?? "", end: r.end ?? "", type: r.type, typed: r.typed })).slice(0, PER_RUN).map((r) => ({
    entityType: "policy", entityId: r.id, stamp: start ? r.start : r.end, investorId: r.investor_id, to: r.email, line: r.line, ownerId: r.owner_id,
    variables: { client_name: r.client, policy_number: r.policy_number, insurer: said(r.insurer, "the insurer"), ...(start ? { trip_start: formatDate(r.start), trip_end: r.end ? formatDate(r.end) : "your return" } : {}) },
  }));
}

/** An RFQ or an opportunity, with the client and the person looking after it. */
const OPPORTUNITY = sql`JOIN investors i ON i.id = o.investor_id AND i.tenant_id = o.tenant_id AND i.deleted_at IS NULL AND i.date_of_demise IS NULL
  LEFT JOIN users ow ON ow.id = COALESCE(o.owner_id, i.rm_id) AND ow.status = 'active' AND ow.deleted_at IS NULL`;
const money = (v: unknown) => formatMoney(Number(v), { scale: "full" });
const product = (type: string) => `${typeLabel(type).toLowerCase()} insurance`;

/** Thanks to an insurer for its quote, once. Not for a request brought in from the old CRM. */
async function quotesReceived(tx: Tx, tenantId: string, since: Date): Promise<Due[]> {
  const rows = (await tx.execute(sql`
    SELECT q.id, q.insurer, q.email, q.premium::float8 AS premium, r.rfq_no, r.policy_type, i.name AS client, ${lineSql("r")} AS line, ow.id AS owner_id
      FROM insurance_rfq_quotes q JOIN insurance_rfqs r ON r.id = q.rfq_id AND r.tenant_id = q.tenant_id JOIN client_opportunities o ON o.id = r.opportunity_id AND o.tenant_id = r.tenant_id ${OPPORTUNITY}
     WHERE q.tenant_id = ${tenantId}::uuid AND q.status = 'quoted' AND q.premium > 0 AND q.email LIKE '%_@_%' AND r.source_ref IS NULL
       AND q.replied_at >= ${since.toISOString()}::timestamptz AND q.updated_at < now() - make_interval(mins => ${SETTLE_MINUTES}::int) AND ${notLogged(tenantId, "ins_quote_thanks", sql`q.id`, sql`''`)}
     ORDER BY q.replied_at, q.id LIMIT ${PER_RUN}::int`)).rows as Row[];
  return rows.map((r) => {
    // One desk, several addresses: the first is written to, the others are copied, as with the request.
    const [to, ...cc] = splitEmails(r.email);
    return { entityType: "quote", entityId: r.id, stamp: "", to, cc, line: r.line, ownerId: r.owner_id, variables: { client_name: r.client, insurer: r.insurer, premium: money(r.premium), product: product(r.policy_type), rfq_no: r.rfq_no } };
  });
}

/** The client's choice of quote. Choosing another insurer later is said again. */
async function quotesChosen(tx: Tx, tenantId: string, since: Date): Promise<Due[]> {
  const chosen = sql`COALESCE(NULLIF(o.step_details #> '{gi_review,chosen}', 'null'::jsonb), o.step_details #> '{li_quotation,chosen}')`, insurer = sql`btrim(COALESCE(${chosen} ->> 'insurer', ''))`;
  const rows = (await tx.execute(sql`
    SELECT o.id, o.investor_id, ${insurer} AS insurer, ${chosen} ->> 'premium' AS premium, r.policy_type, o.product, i.name AS client, i.email, ${lineSql("r")} AS line, ow.id AS owner_id
      FROM client_opportunities o ${OPPORTUNITY} LEFT JOIN insurance_rfqs r ON r.opportunity_id = o.id AND r.tenant_id = o.tenant_id
      JOIN blueprint_instances bi ON bi.tenant_id = o.tenant_id AND bi.subject_type = 'opportunity' AND bi.subject_id = o.id AND bi.current_stage_key IN (${inList(AFTER)})
     WHERE o.tenant_id = ${tenantId}::uuid AND o.pipeline = 'insurance' AND o.status = 'open' AND r.source_ref IS NULL AND i.email LIKE '%_@_%' AND ${insurer} <> ''
       AND (SELECT max(x.entered_at) FROM blueprint_stage_history x WHERE x.tenant_id = o.tenant_id AND x.subject_type = 'opportunity' AND x.subject_id = o.id AND x.stage_key IN ('gi_boe', 'li_submitted'))
           BETWEEN ${since.toISOString()}::timestamptz AND now() - make_interval(mins => ${SETTLE_MINUTES}::int)
       AND ${notLogged(tenantId, "ins_quote_chosen", sql`o.id`, sql`lower(${insurer})`)}
     ORDER BY o.created_at, o.id LIMIT ${PER_RUN}::int`)).rows as Row[];
  return rows.filter((r) => Number(r.premium) > 0).map((r) => ({
    entityType: "opportunity", entityId: r.id, stamp: r.insurer.toLowerCase(), investorId: r.investor_id, to: r.email, line: r.line, ownerId: r.owner_id,
    variables: { client_name: r.client, insurer: r.insurer, premium: money(r.premium), product: product(r.policy_type ?? startingType(r.product)) },
  }));
}

const DUE: Record<string, (tx: Tx, tenantId: string, since: Date) => Promise<Due[]>> = {
  ins_policy_issued: policiesIssued, ins_quote_thanks: quotesReceived, ins_quote_chosen: quotesChosen,
  ins_renewal_due: renewalsDue, ins_claim_registered: claimsRegistered, ins_claim_settled: claimsSettled, ins_claim_papers: claimPapers,
  ins_trip_start: (tx, t, since) => trips(tx, t, "ins_trip_start", since), ins_trip_end: (tx, t, since) => trips(tx, t, "ins_trip_end", since),
};

/** Who each mail leaves from, looked up once a run. A person with no mailbox, in a firm with none, holds the mail back. */
function senders(tenantId: string, settings: MailSettings) {
  const known = new Map<string, Promise<{ ok: boolean; name: string }>>();
  return (d: Due) => {
    const id = senderFor(d.line, d.ownerId, settings), key = id ?? "";
    if (!known.has(key)) known.set(key, withTenant(tenantId, async (tx) => {
      const s = await resolveEmailSender(tx, tenantId, id ?? undefined);
      const [u] = id ? (await tx.execute(sql`SELECT name FROM users WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid`)).rows as Row[] : [];
      return { ok: !!(s.smtp?.host || s.apiKey || process.env.RESEND_API_KEY), name: said(u?.name, "") };
    }, SYS));
    return known.get(key)!.then((x) => ({ ...x, id }));
  };
}

async function sendOne(tenantId: string, key: string, d: Due, from: { id: string | null; name: string }, copyTo: string | null): Promise<"sent" | "failed" | "skipped" | null> {
  const [log] = await withTenant(tenantId, async (tx) => (await tx.execute(sql`
    INSERT INTO insurance_mail_log (tenant_id, key, entity_type, entity_id, stamp) VALUES (${tenantId}::uuid, ${key}, ${d.entityType}, ${d.entityId}::uuid, ${d.stamp})
    ON CONFLICT DO NOTHING RETURNING id`)).rows as Array<{ id: string }>, SYS);
  if (!log) return null;
  const copies = [...(d.cc ?? []), ...(copyTo ? [copyTo] : [])];
  let status: "sent" | "failed" | "skipped" = "failed", reason: string | null = null, comm: string | null = null, again = false;
  try {
    const r = await withTenant(tenantId, (tx) => dispatch(tx, {
      tenantId, channel: "email", templateKey: key, category: "transactional", recipient: d.to, investorId: d.investorId, actorUserId: from.id ?? undefined,
      variables: { ...d.variables, signed_by: from.name }, idempotencyKey: log.id, meta: { trigger: key, [`${d.entityType}Id`]: d.entityId, ...(copies.length ? { cc: copies } : {}) },
    }), SYS);
    status = r.status === "queued" ? "sent" : r.status;
    reason = r.error ?? r.skipped?.reason ?? null;
    comm = r.communicationId;
    // Too many mails this minute: nothing went, so it is tried again.
    again = r.skipped?.reason === "skipped_rate_limit";
  } catch (e) {
    reason = (e as Error).message;
  }
  await withTenant(tenantId, (tx) => tx.execute(again
    ? sql`DELETE FROM insurance_mail_log WHERE id = ${log.id}::uuid AND tenant_id = ${tenantId}::uuid`
    : sql`UPDATE insurance_mail_log SET status = ${status}, reason = ${reason?.slice(0, 300) ?? null}, communication_id = ${comm}::uuid WHERE id = ${log.id}::uuid AND tenant_id = ${tenantId}::uuid`), SYS);
  return again ? null : status;
}

type Bell = { entityType: "policy" | "claim"; id: string; stamp: string; userId: string; title: string; body: string; link: string; late: boolean };

async function renewalBells(tx: Tx, tenantId: string, key: string, since: Date): Promise<Bell[]> {
  const today = istToday(), due = sql`p.next_premium_due_date`, late = key === "bell_renewal_overdue";
  // Overdue only while it can still be won back.
  const window = late
    ? sql`${due} BETWEEN ${today}::date - 30 AND ${today}::date - 1 AND ${due} + 1 >= ${sinceDay(since)}`
    : sql`${due} BETWEEN ${today}::date AND ${today}::date + 7 AND ${due} - 7 >= ${sinceDay(since)}`;
  const rows = (await tx.execute(sql`
    SELECT p.id, p.policy_number, p.insurer, p.policy_type, ${due}::text AS due, i.name AS client, ow.id AS owner_id FROM ${POLICIES}
     WHERE ${toRenew(tenantId)} AND ${window} AND ow.id IS NOT NULL AND ${notLogged(tenantId, key, sql`p.id`, sql`${due}::text`)} ORDER BY ${due}, p.id LIMIT ${BELLS_PER_RUN}::int`)).rows as Row[];
  return rows.map((r) => ({
    entityType: "policy", id: r.id, stamp: r.due, userId: r.owner_id, late, link: `/dashboard/insurance/${r.id}`,
    title: `${r.client}: renewal ${late ? "overdue" : "due"} ${formatDate(r.due)}`, body: [policyTypeLabel(r.policy_type), r.insurer, r.policy_number].filter(Boolean).join(" · "),
  }));
}

async function claimBells(tx: Tx, tenantId: string, key: string, since: Date): Promise<Bell[]> {
  const start = sql`COALESCE(c.intimation_date, (c.created_at AT TIME ZONE 'Asia/Kolkata')::date)`, days = sql`(${istToday()}::date - ${start})`;
  const mark = sql`(CASE WHEN ${days} >= 90 THEN 90 WHEN ${days} >= 60 THEN 60 ELSE 30 END)`;
  const rows = (await tx.execute(sql`
    SELECT c.id, ${days}::int AS days, ${CLAIM_NO} AS claim_no, COALESCE(NULLIF(btrim(c.insurer), ''), p.insurer) AS insurer, i.name AS client, ow.id AS owner_id FROM ${CLAIMS}
     WHERE c.tenant_id = ${tenantId}::uuid AND c.claim_status IN (${inList(CLAIM_OPEN)}) AND ${days} >= 30 AND ${start} + ${mark} >= ${sinceDay(since)}
       AND ow.id IS NOT NULL AND ${notLogged(tenantId, key, sql`c.id`, sql`${mark}::text`)} ORDER BY c.created_at, c.id LIMIT ${BELLS_PER_RUN}::int`)).rows as Row[];
  return rows.map((r) => ({
    entityType: "claim", id: r.id, stamp: String(claimMark(Number(r.days))), userId: r.owner_id, late: Number(r.days) >= 60, link: `/dashboard/insurance-claims/${r.id}`,
    title: `${r.client}: claim open for ${r.days} days`, body: [r.insurer, r.claim_no].filter(Boolean).join(" · "),
  }));
}

const BELLS: Record<string, typeof renewalBells> = { bell_renewal_week: renewalBells, bell_renewal_overdue: renewalBells, bell_claim_open: claimBells };

async function ring(tenantId: string, key: string, since: Date): Promise<number> {
  return withTenant(tenantId, async (tx) => {
    let n = 0;
    for (const b of await BELLS[key](tx, tenantId, key, since)) {
      const [log] = (await tx.execute(sql`
        INSERT INTO insurance_mail_log (tenant_id, key, entity_type, entity_id, stamp, status) VALUES (${tenantId}::uuid, ${key}, ${b.entityType}, ${b.id}::uuid, ${b.stamp}, 'sent')
        ON CONFLICT DO NOTHING RETURNING id`)).rows;
      if (!log) continue;
      await createNotification(tx, { tenantId, userId: b.userId, kind: `insurance.${key}`, severity: b.late ? "warning" : "info", title: b.title, body: b.body, linkUrl: b.link });
      n++;
    }
    return n;
  }, SYS);
}

export async function runInsuranceMails(tenantId: string, now: Date = new Date()): Promise<{ sent: number; failed: number; held: number; bells: number }> {
  const out = { sent: 0, failed: 0, held: 0, bells: 0 };
  if (!mailHours(now) || (await loadTenantLicense(tenantId)).featureFlags?.[MAILS_FLAG] !== true) return out;
  const { on, settings } = await withTenant(tenantId, async (tx) => ({ on: await loadSwitches(tx, tenantId), settings: await loadSettings(tx, tenantId) }), SYS);
  const from = senders(tenantId, settings);
  for (const [key, { onSince }] of on) {
    if (!onSince) continue;
    if (BELLS[key]) { out.bells += await ring(tenantId, key, onSince); continue; }
    if (!DUE[key]) continue;
    for (const d of await withTenant(tenantId, (tx) => DUE[key](tx, tenantId, onSince), SYS)) {
      const who = await from(d);
      if (!who.ok) { out.held++; continue; }
      const r = await sendOne(tenantId, key, d, who, settings.copyTo);
      if (r === "sent") out.sent++;
      else if (r === "failed") out.failed++;
    }
  }
  return out;
}
