/**
 * Related lists on the client page (every firm since Design B,
 * 2026-12-16) — the rows behind each folding card (design B1).
 *
 * One definition per list: its columns and a loader that returns the rows as
 * display cells, newest-relevant first. The card's count comes from
 * `loadRelatedCounts` (related-counts.ts) and must count the same rows the
 * loader lists, so a "View all 8" opens eight rows.
 *
 * Every loader filters by tenant AND client. The caller (the API route) has
 * already checked the viewer may open this client.
 */
import { callTypeLabel, callTypeOf, outcomeLabel, resultLabel } from "@/lib/activities/call-fields";
import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { taskIsAbout } from "@/lib/dashboard/my/window";
import { formatDate, formatMoney, humanise } from "@/lib/format";
import { typeLabel } from "@/lib/insurance/rfq/core";
import { loadClientRfqs } from "@/lib/insurance/rfq/list";
import { COLUMNS, columnOf } from "@/lib/insurance/rfq/list-core";
import { loadClientQuotations } from "@/lib/insurance/rfq/quotations";
import { offered, QUOTATION_COLUMNS, quotationStatus } from "@/lib/insurance/rfq/quotations-core";
import { istToday } from "@/lib/insurance/rfq/renewal-core";
import { familyMeetingOfSql } from "@/lib/review-meetings/family";

export type CellTone = "success" | "warning" | "danger" | "info" | "neutral";
export type Cell = { text: string; tone?: CellTone; muted?: boolean };
/** `riskProfileId`: the first cell opens that risk profile's PDF instead of a link. */
export type RelatedRow = { id: string; href?: string; riskProfileId?: string; cells: Cell[] };

export type RelatedListKey =
  | "open_tasks" | "closed_tasks" | "service_requests" | "calls" | "open_meetings" | "closed_meetings"
  | "notes" | "opportunities" | "holdings" | "transactions" | "sips" | "business_entries"
  | "insurance" | "rfqs" | "quotations" | "claims" | "fixed_deposits" | "expected_inflows" | "risk_profiles" | "nominees"
  | "family" | "referrals" | "emails" | "whatsapp" | "documents";

type Ctx = { tx: Tx; tenantId: string; investorId: string; limit: number; offset: number };

type Def = {
  columns: string[];
  /** "Next" for work still ahead (open tasks, upcoming meetings), else "Latest". */
  previewPrefix: "Next" | "Latest";
  load: (c: Ctx) => Promise<RelatedRow[]>;
};

/** Meeting statuses still ahead of the client. */
export const OPEN_MEETING_STATUSES = ["scheduled", "confirmed", "in_progress", "rescheduled"] as const;

const t = (c: Ctx) => sql`${c.tenantId}::uuid`;
const i = (c: Ctx) => sql`${c.investorId}::uuid`;
const page = (c: Ctx) => sql`LIMIT ${c.limit}::int OFFSET ${c.offset}::int`;

async function rows<T>(c: Ctx, q: SQL): Promise<T[]> {
  const res = await c.tx.execute(q);
  return (res.rows ?? []) as T[];
}

const s = (v: unknown): string => (v == null ? "" : String(v));
const date = (v: unknown): Cell => ({ text: v ? formatDate(v as string) : "—", muted: !v });
const dateTime = (v: unknown): Cell => ({ text: v ? formatDate(v as string, "dateTime") : "—", muted: !v });
const money = (v: unknown): Cell => ({ text: v == null || v === "" ? "—" : formatMoney(v as string), muted: v == null || v === "" });
const text = (v: unknown, fallback = "—"): Cell => {
  const x = s(v).trim();
  return x ? { text: x } : { text: fallback, muted: true };
};

/** A status word as a coloured pill: green done, amber in hand, red failed. */
export function statusCell(v: unknown): Cell {
  const raw = s(v).trim();
  if (!raw) return { text: "—", muted: true };
  const k = raw.toLowerCase();
  const tone: CellTone =
    /(complet|done|closed|resolved|settled|active|won|confirmed|success|processed|delivered|read|sent|invested|verified|in.?force|issued)/.test(k)
      ? "success"
      : /(reject|fail|bounce|lapse|lost|cancel|declin|no.?show|overdue|breach|stopped|not.?solved)/.test(k)
        ? "danger"
        : /(pending|process|progress|started|open|scheduled|new|queued|link|underwriting|proposed|await|hold|rescheduled)/.test(k)
          ? "warning"
          : "neutral";
  return { text: humanise(raw), tone };
}

const DEFS: Record<RelatedListKey, Def> = {
  open_tasks: {
    columns: ["Subject", "Due", "Status", "Assignee"],
    previewPrefix: "Next",
    load: async (c) => {
      const r = await rows<{ id: string; title: string; due_at: string | null; status: string; assignee: string | null; late: boolean }>(c, sql`
        SELECT t.id, t.title, t.due_at, t.status, u.name AS assignee,
               (t.due_at IS NOT NULL AND t.due_at < now()) AS late
          FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
         WHERE t.tenant_id = ${t(c)} AND t.deleted_at IS NULL AND ${taskIsAbout("t", i(c))}
           AND t.status NOT IN ('completed','cancelled')
         ORDER BY t.due_at ASC NULLS LAST, t.created_at DESC ${page(c)}`);
      return r.map((x) => ({
        id: x.id,
        href: `/dashboard/tasks/${x.id}`,
        cells: [
          text(x.title, "Untitled task"),
          x.due_at ? { text: `${formatDate(x.due_at)}${x.late ? " · late" : ""}`, tone: x.late ? "danger" : undefined } : date(null),
          statusCell(x.status),
          text(x.assignee, "Unassigned"),
        ],
      }));
    },
  },
  closed_tasks: {
    columns: ["Subject", "Closed", "Status", "Assignee"],
    previewPrefix: "Latest",
    load: async (c) => {
      const r = await rows<{ id: string; title: string; closed: string | null; status: string; assignee: string | null }>(c, sql`
        SELECT t.id, t.title, COALESCE(t.completed_at, t.updated_at) AS closed, t.status, u.name AS assignee
          FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
         WHERE t.tenant_id = ${t(c)} AND t.deleted_at IS NULL AND ${taskIsAbout("t", i(c))}
           AND t.status IN ('completed','cancelled')
         ORDER BY COALESCE(t.completed_at, t.updated_at) DESC ${page(c)}`);
      return r.map((x) => ({
        id: x.id, href: `/dashboard/tasks/${x.id}`,
        cells: [text(x.title, "Untitled task"), date(x.closed), statusCell(x.status), text(x.assignee, "Unassigned")],
      }));
    },
  },
  service_requests: {
    columns: ["Ticket", "Subject", "Status", "Opened"],
    previewPrefix: "Latest",
    load: async (c) => {
      const r = await rows<{ id: string; ticket_no: string | null; subject: string | null; type: string | null; status: string; created_at: string }>(c, sql`
        SELECT s.id, s.ticket_no, s.subject, s.type, s.status, s.created_at
          FROM service_requests s
         WHERE s.tenant_id = ${t(c)} AND s.investor_id = ${i(c)} AND s.type IS DISTINCT FROM 'feedback'
         ORDER BY s.created_at DESC ${page(c)}`);
      return r.map((x) => ({
        id: x.id, href: `/dashboard/service-requests/${x.id}`,
        cells: [text(x.ticket_no), text(x.subject || (x.type ? humanise(x.type) : "")), statusCell(x.status), date(x.created_at)],
      }));
    },
  },
  calls: {
    columns: ["Subject", "When", "Type", "Result", "Owner"],
    previewPrefix: "Latest",
    // Scheduled calls (open tasks of type "call") first, soonest first; then
    // the calls and visits that happened, newest first. Each opens its page.
    load: async (c) => {
      const r = await rows<{
        src: "task" | "call"; id: string; at: string; kind: string | null; direction: string | null;
        status: string | null; subject: string | null; result: string | null; by: string | null;
      }>(c, sql`
        SELECT * FROM (
          SELECT 'task'::text AS src, t.id, t.due_at AS at, 'call'::text AS kind, NULL::text AS direction,
                 'scheduled'::text AS status, regexp_replace(t.title, '^Call:\\s*', '') AS subject, NULL::text AS result,
                 u.name AS by, 0 AS grp
            FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
           WHERE t.tenant_id = ${t(c)} AND t.deleted_at IS NULL AND t.type = 'call'
             AND t.status NOT IN ('completed','cancelled') AND ${taskIsAbout("t", i(c))}
          UNION ALL
          SELECT 'call', a.id, a.occurred_at, a.kind, a.direction, a.status, a.subject, a.result, u.name, 1
            FROM activities a LEFT JOIN users u ON u.id = a.owner_user_id
           WHERE a.tenant_id = ${t(c)} AND a.subject_type = 'investor' AND a.subject_id = ${i(c)}
             AND a.kind IN ('call','visit')
        ) x
        ORDER BY grp, CASE WHEN grp = 0 THEN at END ASC NULLS LAST, at DESC ${page(c)}`);
      return r.map((x) => {
        if (x.src === "task") {
          return {
            id: x.id,
            href: `/dashboard/tasks/${x.id}`,
            cells: [text(x.subject, "Call"), dateTime(x.at), { text: "Scheduled", tone: "warning" as const }, text(""), text(x.by)],
          };
        }
        const type = callTypeOf({ kind: x.kind ?? "call", direction: x.direction, status: x.status });
        const failed = ["no_answer", "busy", "failed", "left_voicemail", "no_show"].includes(String(x.status ?? ""));
        return {
          id: x.id,
          href: `/dashboard/calls/${x.id}`,
          cells: [
            text(x.subject, callTypeLabel(type)),
            dateTime(x.at),
            { text: callTypeLabel(type) },
            failed ? { text: outcomeLabel(x.status) ?? humanise(String(x.status)), tone: "danger" as const } : text(resultLabel(x.result) ?? ""),
            text(x.by),
          ],
        };
      });
    },
  },
  open_meetings: {
    columns: ["Title", "When", "Mode", "Host"],
    previewPrefix: "Next",
    load: (c) => meetings(c, true),
  },
  closed_meetings: {
    columns: ["Title", "When", "Mode", "Status"],
    previewPrefix: "Latest",
    load: (c) => meetings(c, false),
  },
  notes: {
    columns: ["Note", "By", "When"],
    previewPrefix: "Latest",
    load: async (c) => {
      const r = await rows<{ id: string; notes: string; by: string | null; occurred_at: string }>(c, sql`
        SELECT a.id, a.notes, u.name AS by, a.occurred_at
          FROM activities a LEFT JOIN users u ON u.id = a.owner_user_id
         WHERE a.tenant_id = ${t(c)} AND a.subject_type = 'investor' AND a.subject_id = ${i(c)}
           AND NULLIF(btrim(COALESCE(a.notes, '')), '') IS NOT NULL
         ORDER BY a.occurred_at DESC ${page(c)}`);
      return r.map((x) => ({ id: x.id, href: "#rl-sec-notes", cells: [text(x.notes.replace(/\s+/g, " ")), text(x.by), date(x.occurred_at)] }));
    },
  },
  opportunities: {
    columns: ["Product", "Status", "Owner", "Opened"],
    previewPrefix: "Latest",
    load: async (c) => {
      const r = await rows<{ id: string; product: string; status: string; owner: string | null; created_at: string }>(c, sql`
        SELECT o.id, o.product, o.status, u.name AS owner, o.created_at
          FROM client_opportunities o LEFT JOIN users u ON u.id = o.owner_id
         WHERE o.tenant_id = ${t(c)} AND o.investor_id = ${i(c)}
         ORDER BY (o.status = 'open') DESC, o.created_at DESC ${page(c)}`);
      return r.map((x) => ({
        id: x.id, href: `/dashboard/opportunities/${x.id}`,
        cells: [text(humanise(x.product)), statusCell(x.status), text(x.owner), date(x.created_at)],
      }));
    },
  },
  holdings: {
    columns: ["Folio", "AMC", "Registrar", "Value"],
    previewPrefix: "Latest",
    load: async (c) => {
      const r = await rows<{ id: string; folio_number: string; amc_name: string | null; rta: string | null; aum: string | null }>(c, sql`
        SELECT f.id, f.folio_number, f.amc_name, f.rta, f.aum
          FROM folios f
         WHERE f.tenant_id = ${t(c)} AND f.investor_id = ${i(c)}
         ORDER BY f.aum DESC NULLS LAST, f.folio_number ${page(c)}`);
      return r.map((x) => ({ id: x.id, href: "#rel-folios", cells: [text(x.folio_number), text(x.amc_name), text(x.rta?.toUpperCase()), money(x.aum)] }));
    },
  },
  transactions: {
    columns: ["Date", "Scheme", "Type", "Amount", "Status"],
    previewPrefix: "Latest",
    load: async (c) => {
      const r = await rows<{ id: string; order_date: string | null; scheme_name: string | null; type: string | null; amount: string | null; status: string | null }>(c, sql`
        SELECT x.id, x.order_date, x.scheme_name, x.type, x.amount, x.status
          FROM transactions x
         WHERE x.tenant_id = ${t(c)} AND x.investor_id = ${i(c)}
         ORDER BY x.order_date DESC NULLS LAST, x.created_at DESC ${page(c)}`);
      return r.map((x) => ({
        id: x.id,
        href: "#rl-sec-transactions",
        cells: [date(x.order_date), text(x.scheme_name), text(x.type ? humanise(x.type) : ""), money(x.amount), statusCell(x.status)],
      }));
    },
  },
  sips: {
    columns: ["Scheme", "Amount", "Date", "Status"],
    previewPrefix: "Latest",
    load: async (c) => {
      const r = await rows<{ id: string; scheme_name: string | null; amount: string | null; frequency: string | null; sip_date: number | null; status: string }>(c, sql`
        SELECT p.id, p.scheme_name, p.amount, p.frequency, p.sip_date, p.status
          FROM sips p
         WHERE p.tenant_id = ${t(c)} AND p.investor_id = ${i(c)} AND p.status = 'active'
         ORDER BY p.amount DESC NULLS LAST ${page(c)}`);
      return r.map((x) => ({
        id: x.id,
        href: "#rel-sips",
        cells: [
          text(x.scheme_name),
          { text: `${formatMoney(x.amount)}${x.frequency && x.frequency !== "monthly" ? ` · ${humanise(x.frequency)}` : ""}` },
          text(x.sip_date ? `${x.sip_date} of the month` : ""),
          statusCell(x.status),
        ],
      }));
    },
  },
  business_entries: {
    columns: ["Date", "Product", "Amount", "Status"],
    previewPrefix: "Latest",
    load: async (c) => {
      const r = await rows<{ id: string; business_date: string; product_type: string | null; amc_name: string | null; scheme: string | null; total_amount: string | null; status: string }>(c, sql`
        SELECT b.id, b.business_date, b.product_type, b.amc_name, b.total_amount, b.status,
               (SELECT l.scheme_name FROM business_entry_lines l WHERE l.entry_id = b.id ORDER BY l.sort_order LIMIT 1) AS scheme
          FROM business_entries b
         WHERE b.tenant_id = ${t(c)} AND b.investor_id = ${i(c)} AND b.status NOT IN ('cancelled','rejected')
         ORDER BY b.business_date DESC, b.created_at DESC ${page(c)}`);
      return r.map((x) => ({
        id: x.id, href: `/dashboard/business-entries/${x.id}`,
        cells: [date(x.business_date), text(x.scheme || x.amc_name || (x.product_type ? humanise(x.product_type) : "")), money(x.total_amount), statusCell(x.status)],
      }));
    },
  },
  insurance: {
    columns: ["Policy", "Insurer", "Premium", "Status"],
    previewPrefix: "Latest",
    load: async (c) => {
      const r = await rows<{ id: string; plan_name: string | null; policy_number: string | null; insurer: string | null; annual_premium: string | null; status: string | null }>(c, sql`
        SELECT p.id, p.plan_name, p.policy_number, p.insurer, p.annual_premium, p.status
          FROM insurance_policies p
         WHERE p.tenant_id = ${t(c)} AND p.investor_id = ${i(c)}
         ORDER BY p.created_at DESC ${page(c)}`);
      return r.map((x) => ({
        id: x.id, href: `/dashboard/insurance/${x.id}`,
        cells: [text(x.plan_name || x.policy_number), text(x.insurer), money(x.annual_premium), statusCell(x.status)],
      }));
    },
  },
  rfqs: {
    columns: ["RFQ", "Insurance", "Raised on", "Status"],
    previewPrefix: "Latest",
    load: async (c) => (await loadClientRfqs(c.tx, c.tenantId, c.investorId)).slice(c.offset, c.offset + c.limit).map((x) => ({
      id: x.opportunityId, href: `/dashboard/opportunities/${x.opportunityId}`,
      cells: [text(x.rfqNo), text(typeLabel(x.policyType)), date(x.createdOn), step(COLUMNS, columnOf(x))],
    })),
  },
  quotations: {
    columns: ["Quotation", "Offered", "Premium", "Status"],
    previewPrefix: "Latest",
    load: async (c) => (await loadClientQuotations(c.tx, c.tenantId, c.investorId)).slice(c.offset, c.offset + c.limit).map((x) => {
      const pick = x.chosen ?? offered(x)?.option;
      return {
        id: x.opportunityId, href: `/dashboard/opportunities/${x.opportunityId}`,
        cells: [text([x.rfqNo, x.policy].filter(Boolean).join(" · ")), text(pick?.insurer), money(pick?.premium), step(QUOTATION_COLUMNS, quotationStatus(x, istToday()))],
      };
    }),
  },
  claims: {
    columns: ["Claim", "Insurer", "Claimed", "Status"],
    previewPrefix: "Latest",
    load: async (c) => {
      const r = await rows<{ id: string; claim_type: string | null; policy_number: string | null; insurer: string | null; claimed_amount: string | null; claim_status: string | null }>(c, sql`
        SELECT k.id, k.claim_type, k.policy_number, k.insurer, k.claimed_amount, k.claim_status
          FROM insurance_claims k
         WHERE k.tenant_id = ${t(c)} AND k.investor_id = ${i(c)}
         ORDER BY COALESCE(k.intimation_date, k.created_at::date) DESC ${page(c)}`);
      return r.map((x) => ({
        id: x.id, href: `/dashboard/insurance-claims/${x.id}`,
        cells: [text([x.claim_type && humanise(x.claim_type), x.policy_number].filter(Boolean).join(" · ")), text(x.insurer), money(x.claimed_amount), statusCell(x.claim_status)],
      }));
    },
  },
  fixed_deposits: {
    columns: ["Issuer", "Deposit", "Matures", "Status"],
    previewPrefix: "Latest",
    load: async (c) => {
      const r = await rows<{ id: string; issuer: string; principal: string | null; maturity_date: string | null; status: string }>(c, sql`
        SELECT d.id, d.issuer, d.principal, d.maturity_date, d.status
          FROM fixed_deposits d
         WHERE d.tenant_id = ${t(c)} AND d.investor_id = ${i(c)} AND d.deleted_at IS NULL
         ORDER BY (d.status = 'active') DESC, d.maturity_date ASC NULLS LAST ${page(c)}`);
      return r.map((x) => ({
        id: x.id, href: `/dashboard/fixed-deposits/${x.id}`,
        cells: [text(x.issuer), money(x.principal), date(x.maturity_date), statusCell(x.status)],
      }));
    },
  },
  expected_inflows: {
    columns: ["Source", "Amount", "Expected on", "Status"],
    previewPrefix: "Next",
    load: async (c) => {
      const r = await rows<{ id: string; source_type: string | null; expected_amount: string | null; expected_on: string | null; status: string }>(c, sql`
        SELECT e.id, e.source_type, e.expected_amount, e.expected_on, e.status
          FROM expected_inflows e
         WHERE e.tenant_id = ${t(c)} AND e.investor_id = ${i(c)}
         ORDER BY e.expected_on ASC NULLS LAST ${page(c)}`);
      return r.map((x) => ({
        id: x.id,
        href: "#rl-sec-expected_inflows",
        cells: [text(x.source_type ? humanise(x.source_type) : ""), money(x.expected_amount), date(x.expected_on), statusCell(x.status)],
      }));
    },
  },
  risk_profiles: {
    columns: ["Date", "Category", "Score", "Signed"],
    previewPrefix: "Latest",
    load: async (c) => {
      const r = await rows<{ id: string; profile_date: string | null; final_category: string | null; total_score: number | null; signed_at: string | null; provisional: boolean | null }>(c, sql`
        SELECT r.id, r.profile_date, r.final_category, r.total_score, r.signed_at, r.provisional
          FROM risk_profile_responses r
         WHERE r.tenant_id = ${t(c)} AND r.investor_id = ${i(c)}
         ORDER BY COALESCE(r.profile_date, r.created_at::date) DESC ${page(c)}`);
      return r.map((x) => ({
        id: x.id,
        riskProfileId: x.id,
        cells: [
          date(x.profile_date),
          text(x.final_category ? humanise(x.final_category) : ""),
          text(x.total_score != null ? String(x.total_score) : ""),
          x.signed_at ? { text: formatDate(x.signed_at), tone: "success" } : { text: x.provisional ? "Provisional" : "Not signed", tone: "warning" },
        ],
      }));
    },
  },
  nominees: {
    columns: ["Name", "Relation", "Share"],
    previewPrefix: "Latest",
    load: async (c) => {
      const [inv] = await rows<{ nominees: Array<{ name?: string; relation?: string; share?: number | string; percentage?: number | string }> | null; nominee_name: string | null; nominee_relation: string | null }>(c, sql`
        SELECT v.nominees, v.nominee_name, v.nominee_relation FROM investors v
         WHERE v.tenant_id = ${t(c)} AND v.id = ${i(c)}`);
      const list = Array.isArray(inv?.nominees) && inv.nominees.length
        ? inv.nominees
        : inv?.nominee_name ? [{ name: inv.nominee_name, relation: inv.nominee_relation ?? undefined }] : [];
      return list.slice(c.offset, c.offset + c.limit).map((n, k) => {
        const share = n.share ?? n.percentage;
        return {
          id: `n${c.offset + k}`, href: "#rl-sec-nominees",
          cells: [text(n.name), text(n.relation ? humanise(n.relation) : ""), text(share != null && share !== "" ? `${share}%` : "")],
        };
      });
    },
  },
  family: {
    columns: ["Name", "Role", "AUM", "Status"],
    previewPrefix: "Latest",
    load: async (c) => {
      const r = await rows<{ id: string; name: string; family_role: string | null; aum: string | null; status: string | null }>(c, sql`
        SELECT m.id, m.name, m.family_role, m.aum, m.status
          FROM investors me JOIN investors m ON m.tenant_id = me.tenant_id AND m.family_id = me.family_id AND m.id <> me.id
         WHERE me.tenant_id = ${t(c)} AND me.id = ${i(c)} AND me.family_id IS NOT NULL
           AND m.deleted_at IS NULL AND m.merged_into_id IS NULL
         ORDER BY (m.family_role = 'head') DESC, m.aum DESC NULLS LAST, m.name ${page(c)}`);
      return r.map((x) => ({
        id: x.id, href: `/dashboard/investors/${x.id}`,
        cells: [text(x.name), text(x.family_role ? humanise(x.family_role) : "Member"), money(x.aum), statusCell(x.status)],
      }));
    },
  },
  referrals: {
    columns: ["Name", "Stage", "Referred on"],
    previewPrefix: "Latest",
    load: async (c) => {
      const leads = await rows<{ id: string; name: string | null; stage: string | null; created_at: string; converted_investor_id: string | null }>(c, sql`
        SELECT l.id, l.name, l.stage, l.created_at, l.converted_investor_id
          FROM leads l
         WHERE l.tenant_id = ${t(c)} AND l.referred_by_investor_id = ${i(c)}
         ORDER BY l.created_at DESC`);
      const [inv] = await rows<{ referrals: Array<{ name?: string; relation?: string }> | null }>(c, sql`
        SELECT v.referrals FROM investors v WHERE v.tenant_id = ${t(c)} AND v.id = ${i(c)}`);
      const all: RelatedRow[] = [
        ...leads.map((l) => ({
          id: l.id,
          href: l.converted_investor_id ? `/dashboard/investors/${l.converted_investor_id}` : `/dashboard/leads/${l.id}`,
          cells: [text(l.name, "Unnamed lead"), l.converted_investor_id ? { text: "Client", tone: "success" as const } : statusCell(l.stage), date(l.created_at)],
        })),
        ...(Array.isArray(inv?.referrals) ? inv.referrals : []).map((p, k) => ({
          id: `r${k}`, href: "#rl-sec-referrals",
          cells: [text(p.name), text(p.relation ? humanise(p.relation) : "Noted on the client"), date(null)],
        })),
      ];
      return all.slice(c.offset, c.offset + c.limit);
    },
  },
  emails: { columns: ["Sent", "Subject", "Status"], previewPrefix: "Latest", load: (c) => comms(c, "email") },
  whatsapp: { columns: ["Sent", "Message", "Status"], previewPrefix: "Latest", load: (c) => comms(c, "whatsapp") },
  documents: {
    columns: ["Name", "Category", "Uploaded", "Expires"],
    previewPrefix: "Latest",
    load: async (c) => {
      const r = await rows<{ id: string; name: string; category: string | null; created_at: string; expires_on: string | null }>(c, sql`
        SELECT d.id, d.name, d.category, d.created_at, d.expires_on
          FROM compliance_documents d
         WHERE d.tenant_id = ${t(c)} AND d.related_entity_type = 'investor' AND d.related_entity_id = ${i(c)}
           AND d.superseded_by_id IS NULL
         ORDER BY d.created_at DESC ${page(c)}`);
      // Files open from the Documents section (signed links), never from a bare href.
      return r.map((x) => ({
        id: x.id, href: "#rl-sec-documents",
        cells: [text(x.name), text(x.category ? humanise(x.category) : ""), date(x.created_at), date(x.expires_on)],
      }));
    },
  },
};

/** Where an RFQ or a quotation stands, in the words and colours of its own page. */
const STEP_TONE: Record<string, CellTone> = {
  sent: "info", replies: "warning", shared: "info", client: "info", policy: "warning", approved: "warning", won: "success", rejected: "danger", expired: "danger",
};
const step = (columns: ReadonlyArray<{ key: string; label: string }>, key: string): Cell =>
  ({ text: columns.find((k) => k.key === key)?.label ?? key, tone: STEP_TONE[key] ?? "neutral" });

async function meetings(c: Ctx, open: boolean): Promise<RelatedRow[]> {
  const st = sql.join(OPEN_MEETING_STATUSES.map((x) => sql`${x}`), sql`, `);
  const r = await rows<{ id: string; subject: string | null; meeting_type: string | null; meeting_date: string; duration_minutes: number | null; meeting_mode: string | null; status: string; host: string | null; attended: string | null }>(c, sql`
    SELECT m.id, m.subject, m.meeting_type, m.meeting_date, m.duration_minutes, m.meeting_mode, m.status, u.name AS host,
           CASE WHEN m.with_family THEN (SELECT a.name FROM investors a WHERE a.id = m.investor_id) END AS attended
      FROM review_meetings m LEFT JOIN users u ON u.id = m.rm_id
     WHERE m.tenant_id = ${t(c)}
       AND (m.investor_id = ${i(c)} OR m.attendees @> jsonb_build_array(jsonb_build_object('kind', 'client', 'refId', ${c.investorId}::text)) OR ${familyMeetingOfSql(c.investorId)})
       AND ${open ? sql`m.status IN (${st})` : sql`m.status NOT IN (${st})`}
     ORDER BY m.meeting_date ${open ? sql`ASC` : sql`DESC`} ${page(c)}`);
  return r.map((x) => {
    const end = x.duration_minutes ? new Date(new Date(x.meeting_date).getTime() + x.duration_minutes * 60_000) : null;
    return {
      id: x.id, href: `/dashboard/review-meetings/${x.id}`,
      cells: [
        text([x.subject || (x.meeting_type ? humanise(x.meeting_type) : "Meeting"), x.attended ? `Family meeting (attended by ${x.attended})` : ""].filter(Boolean).join(" · ")),
        { text: `${formatDate(x.meeting_date, "dateTime")}${end ? ` – ${formatDate(end, "time")}` : ""}` },
        text(x.meeting_mode ? humanise(x.meeting_mode) : ""),
        open ? text(x.host) : statusCell(x.status),
      ],
    };
  });
}

async function comms(c: Ctx, channel: "email" | "whatsapp"): Promise<RelatedRow[]> {
  const r = await rows<{ id: string; at: string; subject: string | null; template_key: string | null; status: string }>(c, sql`
    SELECT m.id, COALESCE(m.sent_at, m.created_at) AS at,
           COALESCE(m.payload ->> 'subject', m.payload ->> 'templateName') AS subject, m.template_key, m.status
      FROM communications m
     WHERE m.tenant_id = ${t(c)} AND m.investor_id = ${i(c)} AND m.channel = ${channel}
     ORDER BY COALESCE(m.sent_at, m.created_at) DESC ${page(c)}`);
  return r.map((x) => ({
    id: x.id, href: channel === "email" ? "#rl-sec-emails" : "#rl-sec-whatsapp",
    cells: [date(x.at), text(x.subject || (x.template_key ? humanise(x.template_key) : "")), statusCell(x.status)],
  }));
}

export function isRelatedListKey(k: string): k is RelatedListKey {
  return Object.prototype.hasOwnProperty.call(DEFS, k);
}

export function relatedListColumns(k: RelatedListKey): string[] {
  return DEFS[k].columns;
}

export async function loadRelatedRows(tx: Tx, tenantId: string, investorId: string, key: RelatedListKey, limit: number, offset: number) {
  const def = DEFS[key];
  return { columns: def.columns, rows: await def.load({ tx, tenantId, investorId, limit, offset }) };
}

/**
 * The client's insurance for a person who may not open policies
 * (no `insurance.view`): that there is cover, and when it renews. No insurer,
 * policy number, premium or link.
 */
export async function loadInsuranceBrief(tx: Tx, tenantId: string, investorId: string, limit: number, offset: number) {
  const c = { tx, tenantId, investorId, limit, offset };
  const r = await rows<{ id: string; policy_type: string | null; due: string | null; status: string | null }>(c, sql`
    SELECT p.id, p.policy_type, p.next_premium_due_date::text AS due, p.status
      FROM insurance_policies p
     WHERE p.tenant_id = ${t(c)} AND p.investor_id = ${i(c)}
     ORDER BY p.created_at DESC ${page(c)}`);
  return {
    columns: ["Policy", "Renewal", "Status"],
    rows: r.map((x): RelatedRow => ({
      id: x.id,
      cells: [text(x.policy_type ? humanise(x.policy_type) : ""), date(x.due), statusCell(x.status)],
    })),
  };
}

/**
 * The one-line preview each closed card shows: "Next: Nominee update form ·
 * 18 Dec" — the first row's first two cells.
 */
export async function loadRelatedPreviews(tx: Tx, tenantId: string, investorId: string, keys: RelatedListKey[]) {
  const out: Partial<Record<RelatedListKey, string>> = {};
  for (const k of keys) {
    const [first] = await DEFS[k].load({ tx, tenantId, investorId, limit: 1, offset: 0 });
    if (!first) continue;
    const parts = first.cells.slice(0, 2).map((x) => x.text).filter((x) => x && x !== "—");
    if (parts.length) out[k] = `${DEFS[k].previewPrefix}: ${parts.join(" · ")}`;
  }
  return out;
}
