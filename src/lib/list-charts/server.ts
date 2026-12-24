/** The chart view's numbers (core.ts), grouped in SQL over the list's own WHERE. SERVER-ONLY. */
import { sql, type SQL } from "drizzle-orm";
import { textList } from "@/lib/metrics";
import { leadStageKeySql } from "@/lib/metrics/leads";
import { KYC_STATUS_LABEL } from "@/lib/metrics/book";
import { LEAD_AMOUNT_SQL } from "@/lib/leads/field-filters";
import { leadSourceLabel } from "@/lib/leads/sources";
import { categoryLabels } from "@/lib/investors/client-categories";
import { loadCategoryRows } from "@/lib/investors/client-categories-server";
import { clientTypeLabel } from "@/lib/investors/client-types";
import { humanise } from "@/lib/format";
import {
  bandGroups, monthGroups, pickField, toBars,
  type ChartBar, type ChartField, type ChartGroup, type ChartMeasure, type ChartParams,
} from "./core";

export type ListChartData = {
  fields: { key: string; label: string }[];
  by: string;
  measures: { key: ChartMeasure; label: string }[];
  measure: ChartMeasure;
  bars: ChartBar[];
  /** Which list the bars open. */
  path: string;
};

type Row = { k: string | null; l: string | null; n: number; v: string | number | null };

const NOT_SET = "Not set";
const text = (e: SQL) => sql`lower(btrim(${e}))`;
/** A stored code reads as words; anything a person typed keeps their spelling. */
const say = (v: string) => (/^[a-z0-9_]+$/.test(v) ? humanise(v) : v);

/** Text groups: `param` = the list filter that takes the same (lower-cased) value. */
function textGroups(rows: Row[], param: string, o: { label?: (k: string, l: string) => string; none?: ChartParams | null; blank?: string } = {}): ChartGroup[] {
  const out = new Map<string, ChartGroup>();
  for (const r of rows) {
    const k = r.k ?? "";
    const label = k ? (o.label ?? ((_k, l) => say(l)))(k, r.l ?? k) : o.blank ?? NOT_SET;
    const at = out.get(label);
    if (at) {
      at.count += Number(r.n); at.value += Number(r.v ?? 0);
      if (at.set && k) at.set = { [param]: `${at.set[param]},${k}` };
    } else {
      // A value holding a comma cannot travel in a comma-separated filter.
      out.set(label, { label, count: Number(r.n), value: Number(r.v ?? 0), blank: !k, set: k ? (k.includes(",") ? null : { [param]: k }) : o.none ?? null });
    }
  }
  return [...out.values()];
}

export const LEAD_CHART_FIELDS: ChartField[] = [
  { key: "stage", label: "Stage", order: "given" },
  { key: "source", label: "Source", order: "size" },
  { key: "owner", label: "Owner (RM)", order: "size" },
  { key: "created", label: "Month created", order: "given" },
  { key: "city", label: "City", order: "size" },
];

export async function leadChart(tx: any, o: {
  /** The list's WHERE, over `leads` left-joined to `users` (the owner). */
  where: SQL;
  sp: ChartParams;
  stages: readonly { key: string; label: string; aliases: readonly string[] }[];
  /** We Care's own journey: its columns, not the shared pipeline's. */
  ownStages: boolean;
}): Promise<ListChartData> {
  const field = pickField(LEAD_CHART_FIELDS, o.sp.by);
  const measure: ChartMeasure = o.sp.measure === "amount" ? "amount" : "count";
  const stageKey = o.ownStages
    ? sql`CASE ${sql.join(o.stages.map((s) => sql`WHEN lower(btrim(COALESCE(leads.stage::text, ''))) IN (${textList([s.key, ...s.aliases, ...(s.key === "new" ? [""] : [])])}) THEN ${s.key}::text`), sql` `)} ELSE '' END`
    : leadStageKeySql("leads");
  const [key, label] = {
    stage: [stageKey, sql`NULL::text`],
    source: [sql`leads.source::text`, sql`NULL::text`],
    owner: [sql`leads.owner_id::text`, sql`min(users.name)`],
    created: [sql`to_char(leads.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM')`, sql`NULL::text`],
    city: [text(sql`leads.city`), sql`min(btrim(leads.city))`],
  }[field.key as "stage" | "source" | "owner" | "created" | "city"];
  const rows = (await tx.execute(sql`
    SELECT NULLIF(${key}, '') AS k, ${label} AS l, count(*)::int AS n,
           ${measure === "amount" ? sql`COALESCE(sum(${LEAD_AMOUNT_SQL}), 0)` : sql`count(*)`}::numeric AS v
      FROM leads LEFT JOIN users ON users.id = leads.owner_id
     WHERE ${o.where} GROUP BY 1`)).rows as Row[];

  let groups: ChartGroup[];
  if (field.key === "stage") {
    const of = (k: string | null) => rows.find((r) => r.k === k);
    groups = o.stages.map((s) => ({ label: s.label, count: Number(of(s.key)?.n ?? 0), value: Number(of(s.key)?.v ?? 0), set: { stage: s.key } }));
    const past = of(null);
    if (past) groups.push({ label: "Past the board", count: Number(past.n), value: Number(past.v ?? 0), set: null, blank: true });
  } else if (field.key === "created") {
    groups = monthGroups(rows.filter((r) => r.k).map((r) => ({ ym: r.k!, count: Number(r.n), value: Number(r.v ?? 0) })), o.sp);
  } else if (field.key === "source") {
    groups = textGroups(rows, "source", { label: (k) => leadSourceLabel(k) });
  } else if (field.key === "owner") {
    groups = textGroups(rows, "owner", { label: (_k, l) => l, blank: "Unassigned", none: { unassigned: "1" } });
  } else {
    groups = textGroups(rows, "city");
  }
  return {
    fields: LEAD_CHART_FIELDS, by: field.key,
    measures: [{ key: "count", label: "Leads" }, { key: "amount", label: "Intended amount" }], measure,
    bars: toBars(groups, { order: field.order, measure, path: "/dashboard/leads", sp: o.sp }),
    path: "/dashboard/leads",
  };
}

type ClientField = ChartField & { allowed?: string[] };
const CLIENT_CHART_FIELDS: ClientField[] = [
  { key: "category", label: "Category", order: "size" },
  { key: "rm", label: "RM", order: "size", allowed: ["rm", "rm_id"] },
  { key: "aum", label: "AUM band", order: "given", allowed: ["aum"] },
  { key: "type", label: "Client type", order: "size" },
  { key: "risk", label: "Risk profile", order: "size", allowed: ["risk_profile"] },
  { key: "kyc", label: "KYC", order: "size", allowed: ["kyc_status", "kyc"] },
  { key: "segment", label: "Segment", order: "size", allowed: ["segment_tag", "segment"] },
  { key: "status", label: "Status", order: "size", allowed: ["status"] },
  { key: "city", label: "City", order: "size", allowed: ["city"] },
];

export async function clientChart(tx: any, o: {
  /** The list's WHERE, over `investors`. */
  where: SQL | undefined;
  sp: ChartParams;
  /** The licence's own gate — a chart never shows a field the columns would not. */
  allowed: (field: string) => boolean;
  showAum: boolean;
  showSip: boolean;
  aumBands: { label: string; min?: number; max?: number }[];
}): Promise<ListChartData> {
  const fields = CLIENT_CHART_FIELDS.filter((f) => !f.allowed || f.allowed.some(o.allowed));
  const field = pickField(fields, o.sp.by);
  const measures: ListChartData["measures"] = [
    { key: "count", label: "Clients" },
    ...(o.showAum ? [{ key: "aum" as const, label: "AUM" }] : []),
    ...(o.showSip ? [{ key: "sip" as const, label: "Monthly SIP" }] : []),
  ];
  const measure = pickField(measures, o.sp.measure).key;
  const band = sql`CASE ${sql.join(o.aumBands.map((b, i) => sql`WHEN COALESCE(investors.aum, 0) < ${b.max ?? 1e15} THEN ${String(i)}::text`), sql` `)} END`;
  const [key, label] = {
    category: [sql`upper(btrim(COALESCE(investors.client_category, '')))`, sql`NULL::text`],
    rm: [sql`investors.rm_id::text`, sql`min(users.name)`],
    aum: [band, sql`NULL::text`],
    type: [text(sql`investors.investor_category`), sql`NULL::text`],
    risk: [text(sql`investors.risk_profile`), sql`min(btrim(investors.risk_profile))`],
    kyc: [sql`investors.kyc_status::text`, sql`NULL::text`],
    segment: [sql`investors.segment_tag::text`, sql`NULL::text`],
    // "closed" on this list includes exited (list-filters.ts).
    status: [sql`CASE WHEN investors.status = 'exited' THEN 'closed' ELSE investors.status END`, sql`NULL::text`],
    city: [text(sql`investors.address->>'city'`), sql`min(btrim(investors.address->>'city'))`],
  }[field.key as "category" | "rm" | "aum" | "type" | "risk" | "kyc" | "segment" | "status" | "city"];
  const rows = (await tx.execute(sql`
    SELECT NULLIF(${key}, '') AS k, ${label} AS l, count(*)::int AS n,
           ${measure === "aum" ? sql`COALESCE(sum(investors.aum), 0)` : measure === "sip" ? sql`COALESCE(sum(investors.active_sip_amount), 0)` : sql`count(*)`}::numeric AS v
      FROM investors LEFT JOIN users ON users.id = investors.rm_id
     WHERE ${o.where ?? sql`TRUE`} GROUP BY 1`)).rows as Row[];

  let groups: ChartGroup[];
  switch (field.key) {
    case "aum":
      groups = bandGroups(o.aumBands, rows.filter((r) => r.k != null).map((r) => ({ band: Number(r.k), count: Number(r.n), value: Number(r.v ?? 0) })), o.sp, "aum");
      break;
    case "category": {
      const names = categoryLabels(await loadCategoryRows(tx));
      groups = textGroups(rows, "category", { label: (k) => names[k] ?? k, none: { category: "none" } });
      break;
    }
    case "rm": groups = textGroups(rows, "rm", { label: (_k, l) => l, blank: "No RM assigned", none: { rm: "none" } }); break;
    case "type": groups = textGroups(rows, "inv_category", { label: (k) => clientTypeLabel(k) }); break;
    case "risk": groups = textGroups(rows, "risk"); break;
    case "kyc": groups = textGroups(rows, "kyc", { label: (k) => KYC_STATUS_LABEL[k] ?? say(k) }); break;
    case "segment": groups = textGroups(rows, "segment", { label: (k) => k }); break;
    case "status": groups = textGroups(rows, "status", { none: { status: "none" } }); break;
    default: groups = textGroups(rows, "city");
  }
  return {
    fields, by: field.key, measures, measure,
    bars: toBars(groups, { order: field.order, measure, path: "/dashboard/investors", sp: o.sp }),
    path: "/dashboard/investors",
  };
}
