/**
 * Zoho write-back engine (We Care Freedom Wealth, 2026-12-10).
 *
 * While the firm moves from Zoho CRM to Aina, the team enters only in Aina and
 * every new entry or edit is copied to the SAME record in the firm's own Zoho
 * modules, within a tick or two (the zoho worker, every 30 s):
 *
 *  1. Change tracking — each module keeps a cursor on updated_at (config.ts);
 *     rows changed since are looked at, 50 per module per tick. Failed and
 *     waiting rows are tried again with a back-off (zoho_sync_links.attempts).
 *  2. Which Zoho record — the link this engine saved, else the Zoho id the
 *     import left on the record (cf_zoho_record_id, the task's meta, the
 *     brokerage day's zoho_id), else a lookup for an imported meeting or
 *     MF Transaction (start time + contact, MFT number). A record made in Aina
 *     after the switch-on is CREATED (a contact / lead after a PAN / mobile
 *     check, so one entered in both places is linked, not doubled); anything
 *     older whose Zoho record cannot be found is skipped and says why.
 *  3. Only what changed — at the switch-on every record's state in Aina is
 *     remembered (takeBaseline), and an edit sends the fields that moved since
 *     and differ from Zoho's. So a field Aina already held differently (an
 *     imported meeting's venue, a family address) never overwrites Zoho just
 *     because something else on the record was edited. Nothing is blanked.
 *  4. Quiet — writes go out with trigger [] (api.ts): Zoho's own workflows,
 *     approvals and blueprints do not fire on them.
 *
 * The engine writes to Aina only to remember Zoho ids (zoho_sync_links, and
 * the record's own Zoho id field, with raw SQL that leaves updated_at alone
 * so the change tracker does not see its own write).
 */
import { isDeadStatus } from "@/lib/business/entry-options";
import { createHash } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { ZohoConnection } from "../credentials";
import { coql, coqlString, getFullRecord, getRecords, insertRecords, listUsers, updateRecords, type ZohoRecord } from "./api";
import { claimLease, finishRun, moduleOn, saveCursor, WB_MODULES, type WbModule, type WritebackConfig } from "./config";
import {
  MFT_PRODUCTS,
  mapBrokerageDay,
  mapCall,
  mapClient,
  mapLead,
  mapMeeting,
  mapMft,
  mapRejectionParent,
  mapRisk,
  mapTask,
  mergeSubform,
  mftHead,
  rejectionDetail,
  type MapCtx,
  type BrokerageDayRow,
  type CallRow,
  type ClientRow,
  type EntryLineRow,
  type EntryRow,
  type LeadRow,
  type Mapped,
  type MeetingRow,
  type RejectionRow,
  type RiskRow,
  type TaskRow,
} from "./maps";
import { norm, phone10, sameValue, zDateTime, zNum } from "./values";

export type RunDb = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

export type Outcome = {
  module: WbModule;
  entityId: string;
  label: string;
  action: "create" | "update" | "unchanged" | "skip" | "wait" | "error";
  zohoId?: string;
  fields?: ZohoRecord;
  reason?: string;
};

type Row = Record<string, any> & { id: string; cur_at: string; created_at: string | Date };

type Env = {
  tenantId: string;
  conn: ZohoConnection;
  since: Date;
  db: RunDb;
  dry: boolean;
  on: (m: WbModule) => boolean;
  ctx: Resolver;
  out: Outcome[];
  /** Reading clients / leads an entry needs in Zoho, whoever made them (ensureParties). */
  needed?: boolean;
};

const BATCH = 50;
/** The live run reads oldest change first (the cursor moves forward); the preview shows the newest. */
const ORD = (env: { dry: boolean }) => sql.raw(env.dry ? "DESC" : "ASC");
const LAG_SECONDS = () => Number(process.env.ZOHO_WRITEBACK_LAG_SECONDS ?? 15);
const ZERO_UUID = "00000000-0000-0000-0000-000000000000";
/** Stands for a record the preview would create. */
const NEW_ID = "new";
const ENTITY = (m: WbModule) => `wb_${m}`;

// ── Resolvers: Aina user / client / lead / scheme → Zoho id ───────────────

const userCache = new Map<string, { at: number; byCrm: Map<string, string> }>();
const schemeCache = new Map<string, { at: number; exact: Map<string, string>; loose: Map<string, string> }>();
const HOUR = 3_600_000;

const schemeKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const schemeLoose = (s: string) =>
  schemeKey(
    s.toLowerCase()
      .replace(/\b(regular|reg|plan|growth|gr|option|opt|fund|scheme|the|direct)\b/g, " ")
      .replace(/-/g, " ")
  );

class Resolver implements MapCtx {
  private contacts = new Map<string, string | null>();
  private leads = new Map<string, string | null>();
  constructor(
    private env: { tenantId: string; conn: ZohoConnection; db: RunDb },
    private users: Map<string, string>,
    private schemes: { exact: Map<string, string>; loose: Map<string, string> }
  ) {}

  user = (id?: string | null) => (id ? this.users.get(id) : undefined);
  contact = (id?: string | null) => (id ? this.contacts.get(id) ?? undefined : undefined);
  lead = (id?: string | null) => (id ? this.leads.get(id) ?? undefined : undefined);
  scheme = (names: Array<string | null | undefined>) => {
    for (const n of names) if (n && this.schemes.exact.get(schemeKey(n))) return this.schemes.exact.get(schemeKey(n));
    for (const n of names) if (n && this.schemes.loose.get(schemeLoose(n))) return this.schemes.loose.get(schemeLoose(n));
    return undefined;
  };

  /** Remember a Zoho id learnt during this tick (a client created a moment ago). */
  learnContact(id: string, z: string) {
    this.contacts.set(id, z);
  }
  learnLead(id: string, z: string) {
    this.leads.set(id, z);
  }

  async preload(investorIds: Array<string | null | undefined>, leadIds: Array<string | null | undefined>) {
    const inv = [...new Set(investorIds.filter((x): x is string => !!x && !this.contacts.has(x)))];
    const lds = [...new Set(leadIds.filter((x): x is string => !!x && !this.leads.has(x)))];
    if (!inv.length && !lds.length) return;
    const { tenantId } = this.env;
    await this.env.db(async (tx) => {
      if (inv.length) {
        const r = await tx.execute(sql`
          SELECT i.id, COALESCE(l.zoho_id, i.custom_fields->>'cf_zoho_record_id') AS z
            FROM investors i
            LEFT JOIN zoho_sync_links l ON l.tenant_id = i.tenant_id AND l.entity_type = 'wb_contacts'
                                       AND l.entity_id = i.id::text AND l.zoho_id IS NOT NULL
           WHERE i.tenant_id = ${tenantId}::uuid AND i.id = ANY(${sql.raw(`ARRAY[${inv.map((x) => `'${uuidOnly(x)}'`).join(",")}]`)}::uuid[])
        `);
        for (const x of inv) this.contacts.set(x, null);
        for (const row of r.rows as Array<{ id: string; z: string | null }>) this.contacts.set(row.id, row.z || null);
      }
      if (lds.length) {
        const r = await tx.execute(sql`
          SELECT d.id, COALESCE(l.zoho_id, d.custom_fields->>'cf_zoho_record_id') AS z
            FROM leads d
            LEFT JOIN zoho_sync_links l ON l.tenant_id = d.tenant_id AND l.entity_type = 'wb_leads'
                                       AND l.entity_id = d.id::text AND l.zoho_id IS NOT NULL
           WHERE d.tenant_id = ${tenantId}::uuid AND d.id = ANY(${sql.raw(`ARRAY[${lds.map((x) => `'${uuidOnly(x)}'`).join(",")}]`)}::uuid[])
        `);
        for (const x of lds) this.leads.set(x, null);
        for (const row of r.rows as Array<{ id: string; z: string | null }>) this.leads.set(row.id, row.z || null);
      }
    });
  }
}

/**
 * A client is sent when a PERSON added or edited it since the switch-on — not
 * when a registrar import, the AUM job or a nightly scan touched the row.
 */
const personTouchedClient = (env: { since: Date }) => sql`(
  EXISTS (SELECT 1 FROM audit_log a WHERE a.tenant_id = i.tenant_id AND a.entity_type = 'investor'
             AND (a.entity_id = i.id OR (a.action = 'investor.bulk_field' AND a.after->'ids' @> to_jsonb(i.id::text)))
             AND a.at >= ${env.since.toISOString()}::timestamptz AND a.actor_user_id IS NOT NULL
             AND a.action NOT IN ('investor.view', 'investor.report_pdf', 'investor.statement.send', 'investor.portal.issue',
                                  'investor.portal.revoke', 'investor.client_master_downloaded', 'investor.bulk_export'))
  OR EXISTS (SELECT 1 FROM leads cl WHERE cl.tenant_id = i.tenant_id AND cl.converted_investor_id = i.id
                AND cl.converted_at >= ${env.since.toISOString()}::timestamptz)
)`;

/** Ids interpolated into an ARRAY literal are uuids only — anything else is dropped. */
function uuidOnly(v: string): string {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v : ZERO_UUID;
}
const uuidArray = (ids: string[]) => sql.raw(`ARRAY[${(ids.length ? ids : [ZERO_UUID]).map((x) => `'${uuidOnly(x)}'`).join(",")}]::uuid[]`);

async function loadUsers(env: { tenantId: string; conn: ZohoConnection; db: RunDb }): Promise<Map<string, string>> {
  const hit = userCache.get(env.tenantId);
  if (hit && Date.now() - hit.at < HOUR) return hit.byCrm;
  const byCrm = new Map<string, string>();
  const zoho = await listUsers(env.conn);
  const byEmail = new Map(zoho.filter((u) => u.email).map((u) => [u.email, u]));
  const byName = new Map(zoho.map((u) => [norm(u.name), u]));
  const crm = await env.db(async (tx) =>
    (await tx.execute(sql`SELECT id, name, email FROM users WHERE tenant_id = ${env.tenantId}::uuid`)).rows as Array<{ id: string; name: string; email: string }>
  );
  for (const u of crm) {
    const z = byEmail.get(String(u.email ?? "").toLowerCase()) ?? byName.get(norm(u.name));
    // A disabled Zoho user cannot own a record: Zoho then makes the API user the owner.
    if (z?.active) byCrm.set(u.id, z.id);
  }
  userCache.set(env.tenantId, { at: Date.now(), byCrm });
  return byCrm;
}

async function loadSchemes(env: { tenantId: string; conn: ZohoConnection }) {
  const hit = schemeCache.get(env.tenantId);
  if (hit && Date.now() - hit.at < HOUR) return hit;
  const exact = new Map<string, string>();
  const loose = new Map<string, string>();
  const looseCount = new Map<string, number>();
  for (let page = 0; page < 25; page++) {
    const { rows, more } = await coql(env.conn, `select id, Name from Scheme_List where id is not null limit ${page * 2000}, 2000`);
    for (const r of rows) {
      const name = String(r.Name ?? "");
      if (!name) continue;
      exact.set(schemeKey(name), String(r.id));
      const l = schemeLoose(name);
      looseCount.set(l, (looseCount.get(l) ?? 0) + 1);
      loose.set(l, String(r.id));
    }
    if (!more) break;
  }
  // A loose key two schemes share is no match at all.
  for (const [k, n] of looseCount) if (n > 1) loose.delete(k);
  const v = { at: Date.now(), exact, loose };
  schemeCache.set(env.tenantId, v);
  return v;
}

// ── Links ─────────────────────────────────────────────────────────────────

type Link = { zoho_id: string | null; status: string; meta: Record<string, any> | null };

async function loadLinks(env: Env, module: WbModule, ids: string[]): Promise<Map<string, Link>> {
  if (!ids.length) return new Map();
  const rows = await env.db(async (tx) =>
    (await tx.execute(sql`
      SELECT entity_id, zoho_id, status, meta FROM zoho_sync_links
       WHERE tenant_id = ${env.tenantId}::uuid AND entity_type = ${ENTITY(module)}
         AND entity_id = ANY(${sql.raw(`ARRAY[${ids.map((x) => `'${uuidOnly(x)}'`).join(",")}]`)}::text[])
    `)).rows as Array<Link & { entity_id: string }>
  );
  return new Map(rows.map((r) => [r.entity_id, r]));
}

async function saveOutcomes(env: Env, module: WbModule, zohoModule: string, list: Outcome[], meta: Map<string, Record<string, unknown>> = new Map()) {
  if (env.dry || !list.length) return;
  const status = (o: Outcome) =>
    o.action === "create" || o.action === "update" || o.action === "unchanged" ? "synced" : o.action === "skip" ? "skipped" : o.action === "wait" ? "pending" : "error";
  await env.db(async (tx) => {
    for (const o of list) {
      const s = status(o);
      await tx.execute(sql`
        INSERT INTO zoho_sync_links (tenant_id, entity_type, entity_id, zoho_module, zoho_id, status, last_error, last_synced_at, attempts, meta)
        VALUES (${env.tenantId}::uuid, ${ENTITY(module)}, ${o.entityId}, ${zohoModule}, ${o.zohoId ?? null}, ${s},
                ${o.reason ?? null}, ${s === "synced" ? sql`now()` : null}, ${s === "error" || s === "pending" ? 1 : 0},
                ${JSON.stringify({ ...(meta.get(o.entityId) ?? {}), label: o.label })}::jsonb)
        ON CONFLICT (tenant_id, entity_type, entity_id) DO UPDATE SET
          zoho_id = COALESCE(EXCLUDED.zoho_id, zoho_sync_links.zoho_id),
          zoho_module = EXCLUDED.zoho_module,
          status = EXCLUDED.status,
          last_error = EXCLUDED.last_error,
          last_synced_at = COALESCE(EXCLUDED.last_synced_at, zoho_sync_links.last_synced_at),
          attempts = CASE WHEN EXCLUDED.status IN ('error', 'pending') THEN zoho_sync_links.attempts + 1 ELSE 0 END,
          meta = COALESCE(zoho_sync_links.meta, '{}'::jsonb) || EXCLUDED.meta,
          updated_at = now()
      `);
    }
  });
}

// ── What Aina held at the last look (so an edit sends only what it changed) ──

/** Field → fingerprint of the value Aina would have sent. */
type Base = Record<string, string>;
const BASE_ENTITY = (m: WbModule) => `base_${m}`;
const print = (v: unknown) => createHash("md5").update(JSON.stringify(v)).digest("hex").slice(0, 12);

function baseOf(mapped: Extract<Mapped, { data: ZohoRecord }>): Base {
  const out: Base = {};
  for (const [k, v] of Object.entries(mapped.data)) {
    if (!k.startsWith("$") && !mapped.createOnly?.includes(k) && !mapped.subforms?.[k]) out[k] = print(v);
  }
  return out;
}

async function loadBase(env: Env, module: WbModule, ids: string[]): Promise<Map<string, Base>> {
  if (!ids.length) return new Map();
  const rows = await env.db(async (tx) =>
    (await tx.execute(sql`
      SELECT entity_id, meta->'base' AS base FROM zoho_sync_links
       WHERE tenant_id = ${env.tenantId}::uuid AND entity_type = ${BASE_ENTITY(module)}
         AND entity_id = ANY(${sql.raw(`ARRAY[${ids.map((x) => `'${uuidOnly(x)}'`).join(",")}]`)}::text[])
    `)).rows as Array<{ entity_id: string; base: Base | null }>
  );
  return new Map(rows.filter((r) => r.base).map((r) => [r.entity_id, r.base!]));
}

async function saveBase(env: Env, module: WbModule, zohoModule: string, list: Array<{ id: string; base: Base }>) {
  if (env.dry || !list.length) return;
  await env.db((tx) =>
    tx.execute(sql`
      INSERT INTO zoho_sync_links (tenant_id, entity_type, entity_id, zoho_module, status, meta)
      SELECT ${env.tenantId}::uuid, ${BASE_ENTITY(module)}, x->>'id', ${zohoModule}, 'synced', jsonb_build_object('base', x->'base')
        FROM jsonb_array_elements(${JSON.stringify(list)}::jsonb) x
      ON CONFLICT (tenant_id, entity_type, entity_id) DO UPDATE SET meta = EXCLUDED.meta, updated_at = now()
    `)
  );
}

// ── Module definitions ───────────────────────────────────────────────────

type SimpleDef = {
  key: WbModule;
  zohoModule: string;
  /** Rows of the module, newest change last. `where` narrows (cursor or ids). */
  select: (env: Env, where: SQL, limit: number) => SQL;
  refs?: (r: Row) => { investors?: Array<string | null>; leads?: Array<string | null> };
  /** The Zoho id the import left on the record. */
  native?: (r: Row) => string | null | undefined;
  /** Why this row is not sent at all (deleted, merged …). */
  skip?: (r: Row) => string | undefined;
  /** Find the Zoho record of an imported row that carries no Zoho id. */
  locate?: (env: Env, r: Row) => Promise<string | undefined | "ambiguous">;
  /** Before creating: the same person already in Zoho? */
  duplicate?: (env: Env, r: Row) => Promise<string | undefined | "ambiguous">;
  map: (r: Row, ctx: MapCtx) => Mapped;
  label: (r: Row) => string;
  /** Extra Zoho fields the `same` tests read. */
  readExtra?: string[];
  /** Remember the Zoho id on the record itself. */
  stamp?: (tx: Tx, tenantId: string, r: Row, zohoId: string) => Promise<void>;
  learn?: (ctx: Resolver, r: Row, zohoId: string) => void;
};

const CUR = (alias: string) => sql.raw(`to_char(${alias}.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cur_at`);

/** The one Zoho record a query finds; a failed lookup throws (never read as "not in Zoho", which would create a copy). */
async function oneId(env: Env, query: string): Promise<string | undefined | "ambiguous"> {
  const { rows } = await coql(env.conn, query);
  if (rows.length > 1) return "ambiguous";
  return rows[0]?.id ? String(rows[0].id) : undefined;
}

/** A contact / lead with this mobile AND this name (a family often shares one mobile). */
async function byMobileAndName(env: Env, module: "Contacts" | "Leads", phone: unknown, name: string): Promise<string | undefined | "ambiguous"> {
  const m = phone10(phone);
  if (m.length !== 10) return undefined;
  const { rows } = await coql(env.conn, `select id, Full_Name from ${module} where Mobile like ${coqlString(`%${m}`)} limit 0, 50`);
  const words = (v: unknown) => norm(v).replace(/[^a-z0-9 ]/g, "").split(" ").filter(Boolean).sort().join(" ");
  const hits = rows.filter((r) => words(r.Full_Name) === words(name));
  return hits.length > 1 ? "ambiguous" : hits[0]?.id ? String(hits[0].id) : undefined;
}

async function locateMeeting(env: Env, r: Row): Promise<string | undefined | "ambiguous"> {
  const who = env.ctx.contact(r.investor_id);
  const lead = r.investor_id ? undefined : env.ctx.lead(r.lead_id);
  const start = zDateTime(r.meeting_date);
  if (!start || (!who && !lead) || who === NEW_ID || lead === NEW_ID) return undefined;
  const withWhom = who ? `Who_Id = ${coqlString(who)}` : `What_Id = ${coqlString(lead!)}`;
  return oneId(env, `select id from Events where Start_DateTime = ${coqlString(start)} and ${withWhom} limit 0, 2`);
}

/**
 * Once, at the first tick: pair the imported meetings still ahead (or held in
 * the last week) with their Zoho events. Later, a rescheduled meeting could no
 * longer be found by its start time.
 */
async function prelinkMeetings(env: Env): Promise<void> {
  const from = new Date(env.since.getTime() - 7 * 86_400_000);
  const rows = await env.db(async (tx) =>
    (await tx.execute(sql`
      SELECT m.id, m.meeting_date, m.investor_id, m.lead_id, COALESCE(m.subject, m.with_name, '') AS label
        FROM review_meetings m
       WHERE m.tenant_id = ${env.tenantId}::uuid AND m.created_at < ${env.since.toISOString()}::timestamptz
         AND m.meeting_date >= ${from.toISOString()}::timestamptz
    `)).rows as Array<{ id: string; meeting_date: string; investor_id: string | null; lead_id: string | null; label: string }>
  );
  if (!rows.length) return;
  await env.ctx.preload(rows.map((r) => r.investor_id), rows.map((r) => r.lead_id));
  const minute = (v: unknown) => Math.floor(new Date(String(v)).getTime() / 60_000);
  const events = new Map<string, string[]>();
  for (let page = 0; page < 10; page++) {
    const { rows: ev, more } = await coql(env.conn, `select id, Start_DateTime, Who_Id, What_Id from Events where Start_DateTime >= ${coqlString(zDateTime(from)!)} limit ${page * 2000}, 2000`);
    for (const e of ev) {
      for (const who of [e.Who_Id?.id, e.What_Id?.id]) {
        if (!who) continue;
        const k = `${minute(e.Start_DateTime)}|${who}`;
        events.set(k, [...(events.get(k) ?? []), String(e.id)]);
      }
    }
    if (!more) break;
  }
  await env.db(async (tx) => {
    for (const r of rows) {
      const hit = events.get(`${minute(new Date(r.meeting_date).toISOString())}|${env.ctx.contact(r.investor_id) ?? env.ctx.lead(r.lead_id)}`);
      if (hit?.length !== 1) continue;
      await tx.execute(sql`
        INSERT INTO zoho_sync_links (tenant_id, entity_type, entity_id, zoho_module, zoho_id, status, meta)
        VALUES (${env.tenantId}::uuid, 'wb_meetings', ${r.id}, 'Events', ${hit[0]}, 'synced', ${JSON.stringify({ label: r.label })}::jsonb)
        ON CONFLICT (tenant_id, entity_type, entity_id) DO NOTHING
      `);
    }
  });
}

/**
 * Once per switch-on, before anything is sent: remember what Aina holds on
 * every record Zoho also has, as it stood at the switch-on (a row edited since
 * is left out, so that edit still goes). Pages of 500, ~60k rows for We Care.
 */
async function takeBaseline(env: Env): Promise<void> {
  const PAGE = 500;
  const until = env.since.toISOString();
  const pages = async (table: string, only: SQL = sql`true`) => {
    const ids = await env.db(async (tx) =>
      ((await tx.execute(sql`
        SELECT id FROM ${sql.raw(table)} e
         WHERE e.tenant_id = ${env.tenantId}::uuid AND e.updated_at <= ${until}::timestamptz AND ${only}
      `)).rows as Array<{ id: string }>).map((r) => r.id)
    );
    return Array.from({ length: Math.ceil(ids.length / PAGE) }, (_, i) => ids.slice(i * PAGE, (i + 1) * PAGE));
  };
  const all: Env = { ...env, needed: true };
  for (const [m, table] of [
    ["contacts", "investors"],
    ["leads", "leads"],
    ["meetings", "review_meetings"],
    ["tasks", "tasks"],
    ["brokerage", "equity_brokerage_days"],
  ] as const) {
    const def = DEFS[m];
    for (const ids of await pages(table)) {
      const rows = await env.db(async (tx) => (await tx.execute(def.select(all, sql`${sql.raw(ALIAS[m])}.id = ANY(${uuidArray(ids)}) AND ${sql.raw(ALIAS[m])}.updated_at <= ${until}::timestamptz`, PAGE))).rows as Row[]);
      const refs = rows.map((r) => def.refs?.(r) ?? {});
      await env.ctx.preload(refs.flatMap((x) => x.investors ?? []), refs.flatMap((x) => x.leads ?? []));
      const list: Array<{ id: string; base: Base }> = [];
      for (const r of rows) {
        // Not in Zoho (no id the import left): there is nothing to protect there.
        if (def.native && !def.native(r)) continue;
        const mapped = def.skip?.(r) ? null : def.map(r, env.ctx);
        if (mapped && isMapped(mapped)) list.push({ id: r.id, base: baseOf(mapped) });
      }
      await saveBase(env, m, def.zohoModule, list);
    }
  }
  // Imported MF transactions: the date, client and owner (their lines are always compared row by row).
  for (const ids of await pages("business_entries", sql`e.notes LIKE 'Zoho MFT%'`)) {
    const rows = await env.db(async (tx) =>
      (await tx.execute(sql`
        SELECT e.id, e.business_date::text AS business_date, e.rm_id, e.investor_id, e.associate_name
          FROM business_entries e
         WHERE e.tenant_id = ${env.tenantId}::uuid AND e.id = ANY(${uuidArray(ids)}) AND e.updated_at <= ${until}::timestamptz`)).rows as Row[]
    );
    await env.ctx.preload(rows.map((r) => r.investor_id), []);
    await saveBase(env, "business", "MF_Transaction", rows.map((r) => ({ id: r.id, base: baseOf({ data: mftHead(r as unknown as EntryRow, env.ctx) }) })));
  }
}

const stampCustomId = (table: "investors" | "leads") => async (tx: Tx, tenantId: string, r: Row, zohoId: string) => {
  await tx.execute(sql`
    UPDATE ${sql.raw(table)} SET custom_fields = COALESCE(custom_fields, '{}'::jsonb) || jsonb_build_object('cf_zoho_record_id', ${zohoId}::text)
     WHERE tenant_id = ${tenantId}::uuid AND id = ${r.id}::uuid
       AND NULLIF(custom_fields->>'cf_zoho_record_id', '') IS NULL
  `);
};

const DEFS: Record<Exclude<WbModule, "business" | "sip_rejections">, SimpleDef> = {
  contacts: {
    key: "contacts",
    zohoModule: "Contacts",
    select: (env, where, limit) => sql`
      SELECT i.id, i.name, i.email, i.phone, i.dob::text AS dob, i.pan, i.address, i.occupation, i.employer_name,
             i.onboarded_at, i.client_category, i.risk_profile, i.review_frequency, i.rm_id, i.notes, i.custom_fields,
             i.nominee_name, i.nominee_relation, i.nominee_dob::text AS nominee_dob, f.primary_investor_id AS family_head_id,
             (f.primary_investor_id = i.id) AS is_family_head, i.referred_by_investor_id,
             i.deleted_at, i.merged_into_id, i.created_at, ${CUR("i")}
        FROM investors i
        LEFT JOIN families f ON f.id = i.family_id AND f.tenant_id = i.tenant_id
       WHERE i.tenant_id = ${env.tenantId}::uuid AND ${where}
         AND ${env.needed ? sql`true` : personTouchedClient(env)}
       ORDER BY i.updated_at ${ORD(env)}, i.id ${ORD(env)} LIMIT ${limit}`,
    refs: (r) => ({ investors: [r.family_head_id, r.referred_by_investor_id] }),
    native: (r) => r.custom_fields?.cf_zoho_record_id,
    skip: (r) => (r.merged_into_id ? "Merged into another client" : r.deleted_at ? "Deleted in Aina — Zoho's copy is left as it is" : undefined),
    duplicate: async (env, r) => {
      if (r.pan && /^[A-Z]{5}\d{4}[A-Z]$/.test(r.pan)) {
        const byPan = await oneId(env, `select id from Contacts where Pan_Card_No = ${coqlString(r.pan)} limit 0, 2`);
        if (byPan) return byPan;
      }
      return byMobileAndName(env, "Contacts", r.phone, r.name);
    },
    map: (r, ctx) => mapClient(r as unknown as ClientRow, ctx),
    label: (r) => r.name,
    readExtra: ["Full_Name", "First_Name", "Last_Name"],
    stamp: stampCustomId("investors"),
    learn: (ctx, r, z) => ctx.learnContact(r.id, z),
  },
  leads: {
    key: "leads",
    zohoModule: "Leads",
    select: (env, where, limit) => sql`
      SELECT d.id, d.name, d.email, d.phone, d.city, d.pincode, d.source, d.stage, d.owner_id, d.next_follow_up_at,
             d.notes, d.custom_fields, d.referred_by_investor_id, d.interest_products, d.lost_reason, d.created_at, ${CUR("d")}
        FROM leads d
       WHERE d.tenant_id = ${env.tenantId}::uuid AND ${where}
       ORDER BY d.updated_at ${ORD(env)}, d.id ${ORD(env)} LIMIT ${limit}`,
    refs: (r) => ({ investors: [r.referred_by_investor_id] }),
    native: (r) => r.custom_fields?.cf_zoho_record_id,
    skip: (r) => (r.lost_reason === "__deleted__" ? "Deleted in Aina — Zoho's copy is left as it is" : undefined),
    duplicate: (env, r) => byMobileAndName(env, "Leads", r.phone, r.name),
    map: (r, ctx) => mapLead(r as unknown as LeadRow, ctx),
    label: (r) => r.name,
    readExtra: ["Full_Name", "First_Name", "Last_Name"],
    stamp: stampCustomId("leads"),
    learn: (ctx, r, z) => ctx.learnLead(r.id, z),
  },
  meetings: {
    key: "meetings",
    zohoModule: "Events",
    select: (env, where, limit) => sql`
      SELECT m.id, m.subject, m.meeting_type, m.category, m.meeting_date, m.duration_minutes, m.meeting_mode,
             m.location_or_link, m.status, m.discussion_points, m.rm_id, m.investor_id, m.lead_id, m.with_name,
             i.name AS client_name, m.created_at, ${CUR("m")}
        FROM review_meetings m
        LEFT JOIN investors i ON i.id = m.investor_id AND i.tenant_id = m.tenant_id
       WHERE m.tenant_id = ${env.tenantId}::uuid AND ${where}
       ORDER BY m.updated_at ${ORD(env)}, m.id ${ORD(env)} LIMIT ${limit}`,
    refs: (r) => ({ investors: [r.investor_id], leads: [r.lead_id] }),
    // Found by its start and who it was with: an imported meeting carries no
    // Zoho id, and a create whose answer was lost must not be made twice.
    locate: locateMeeting,
    duplicate: locateMeeting,
    map: (r, ctx) => mapMeeting(r as unknown as MeetingRow, ctx),
    label: (r) => r.subject || r.client_name || r.with_name || "Meeting",
  },
  tasks: {
    key: "tasks",
    zohoModule: "Query_Tracker",
    // The firm's Task Tracker held people's requests, not the CRM's automatic
    // reminders: a task the import brought, or one a person made on the New
    // task form (web or app) since the switch-on.
    select: (env, where, limit) => sql`
      SELECT t.id, t.title, t.type, t.description, t.remarks, t.priority, t.status, t.department, t.assignee_id, t.created_by_id,
             t.started_at, t.due_at, t.created_at, t.meta, t.deleted_at,
             COALESCE(t.related_investor_id, CASE WHEN t.subject_type = 'investor' THEN t.subject_id END) AS investor_id,
             COALESCE(t.related_lead_id, CASE WHEN t.subject_type = 'lead' THEN t.subject_id END) AS lead_id,
             ${CUR("t")}
        FROM tasks t
       WHERE t.tenant_id = ${env.tenantId}::uuid AND ${where}
         AND (
           COALESCE(t.meta, '{}'::jsonb) ? 'zohoTask'
           OR EXISTS (SELECT 1 FROM zoho_sync_links k WHERE k.tenant_id = t.tenant_id AND k.entity_type = 'wb_tasks'
                         AND k.entity_id = t.id::text AND k.zoho_id IS NOT NULL)
           OR (t.created_at >= ${env.since.toISOString()}::timestamptz
               AND NOT (COALESCE(t.meta, '{}'::jsonb) ? 'claimId')
               AND EXISTS (SELECT 1 FROM audit_log a WHERE a.tenant_id = t.tenant_id AND a.entity_type = 'task'
                              AND a.entity_id = t.id AND a.action = 'task.create'))
         )
       ORDER BY t.updated_at ${ORD(env)}, t.id ${ORD(env)} LIMIT ${limit}`,
    refs: (r) => ({ investors: [r.investor_id], leads: [r.lead_id] }),
    native: (r) => (r.meta?.zohoTask ? r.meta?.zohoId : undefined),
    skip: (r) => (r.deleted_at ? "Deleted in Aina — Zoho's copy is left as it is" : undefined),
    map: (r, ctx) => mapTask(r as unknown as TaskRow, ctx),
    label: (r) => r.title,
    readExtra: ["Remarks", "Reason", "If_Not_Solved_Type_a_Reason", "Request_For", "Task_Subject", "Status"],
  },
  calls: {
    key: "calls",
    zohoModule: "Calls",
    // Calls logged in Aina since the switch-on (the imported ones are Zoho's already).
    select: (env, where, limit) => sql`
      SELECT c.id, c.subject, c.notes, c.direction, c.status, c.result, c.occurred_at, c.duration_sec, c.owner_user_id,
             c.subject_type, c.subject_id, c.subject_name, c.created_at, ${CUR("c")}
        FROM activities c
       WHERE c.tenant_id = ${env.tenantId}::uuid AND ${where}
         AND c.kind = 'call' AND c.subject_type IN ('investor', 'lead')
         AND c.created_at >= ${env.since.toISOString()}::timestamptz
       ORDER BY c.updated_at ${ORD(env)}, c.id ${ORD(env)} LIMIT ${limit}`,
    refs: (r) => (r.subject_type === "investor" ? { investors: [r.subject_id] } : { leads: [r.subject_id] }),
    // The same call already in Zoho (its phone app logs calls by itself): never a second copy.
    duplicate: async (env, r) => {
      const who = r.subject_type === "investor" ? env.ctx.contact(r.subject_id) : undefined;
      const lead = r.subject_type === "lead" ? env.ctx.lead(r.subject_id) : undefined;
      const at = zDateTime(r.occurred_at);
      if (!at || (!who && !lead) || who === NEW_ID || lead === NEW_ID) return undefined;
      return oneId(env, `select id from Calls where Call_Start_Time = ${coqlString(at)} and ${who ? `Who_Id = ${coqlString(who)}` : `What_Id = ${coqlString(lead!)}`} limit 0, 2`);
    },
    map: (r, ctx) => mapCall(r as unknown as CallRow, ctx),
    label: (r) => r.subject || r.subject_name || "Call",
  },
  risk_profiles: {
    key: "risk_profiles",
    zohoModule: "Risk_Profiles",
    // A profile the client confirmed in Aina since the switch-on (not a provisional, age-suggested one).
    select: (env, where, limit) => sql`
      SELECT p.id, p.investor_id, i.name AS client_name, p.final_category, i.email, i.phone, i.rm_id, p.created_at, ${CUR("p")}
        FROM risk_profile_responses p
        JOIN investors i ON i.id = p.investor_id AND i.tenant_id = p.tenant_id
       WHERE p.tenant_id = ${env.tenantId}::uuid AND ${where}
         AND p.created_at >= ${env.since.toISOString()}::timestamptz
         AND NOT p.provisional
         AND COALESCE(p.rm_remarks, '') NOT LIKE 'Zoho risk profile%'
       ORDER BY p.updated_at ${ORD(env)}, p.id ${ORD(env)} LIMIT ${limit}`,
    refs: (r) => ({ investors: [r.investor_id] }),
    map: (r, ctx) => mapRisk(r as unknown as RiskRow, ctx),
    label: (r) => r.client_name || "Risk profile",
    readExtra: ["Risk_Assignments"],
  },
  brokerage: {
    key: "brokerage",
    zohoModule: "Equity",
    select: (env, where, limit) => sql`
      SELECT b.id, b.trade_date::text AS trade_date, b.brokerage, b.turnover, b.active_clients, b.created_by, b.zoho_id,
             b.created_at, ${CUR("b")}
        FROM equity_brokerage_days b
       WHERE b.tenant_id = ${env.tenantId}::uuid AND ${where}
         AND (b.zoho_id IS NOT NULL OR b.created_at >= ${env.since.toISOString()}::timestamptz)
       ORDER BY b.updated_at ${ORD(env)}, b.id ${ORD(env)} LIMIT ${limit}`,
    native: (r) => r.zoho_id,
    map: (r, ctx) => mapBrokerageDay(r as unknown as BrokerageDayRow, ctx),
    label: (r) => `Brokerage ${r.trade_date}`,
    stamp: async (tx, tenantId, r, z) => {
      await tx.execute(sql`UPDATE equity_brokerage_days SET zoho_id = ${z} WHERE tenant_id = ${tenantId}::uuid AND id = ${r.id}::uuid AND zoho_id IS NULL`);
    },
  },
};

// ── Shared: plan → (read Zoho, diff) → write → links ─────────────────────

const isMapped = (m: Mapped): m is Extract<Mapped, { data: ZohoRecord }> => !!m.data;

type Plan = {
  entityId: string;
  label: string;
  row: Row;
  mapped: Extract<Mapped, { data: ZohoRecord }>;
  zohoId?: string;
  /** What Aina held before this change; absent for a record it has no memory of. */
  base?: Base;
};

/** The fields of `ours` that Zoho does not already hold — of those changed in Aina since `base`, when there is one. */
export function diffFields(theirs: ZohoRecord, mapped: Plan["mapped"], base?: Base): ZohoRecord {
  const out: ZohoRecord = {};
  const createOnly = new Set(mapped.createOnly ?? []);
  for (const [k, v] of Object.entries(mapped.data)) {
    if (createOnly.has(k) || k.startsWith("$") || mapped.subforms?.[k]) continue;
    if (base && base[k] === print(v)) continue;
    const same = mapped.same?.[k];
    if (same ? same(theirs, v) : sameValue(k, theirs[k], v)) continue;
    out[k] = v;
  }
  for (const [k, ours] of Object.entries(mapped.subforms ?? {})) {
    const merged = mergeSubform(Array.isArray(theirs[k]) ? theirs[k] : [], ours);
    if (merged) out[k] = merged;
  }
  if (out.What_Id && mapped.data.$se_module) out.$se_module = mapped.data.$se_module;
  return out;
}

async function execute(
  env: Env,
  module: WbModule,
  zohoModule: string,
  plans: Plan[],
  opts: { stamp?: SimpleDef["stamp"]; learn?: SimpleDef["learn"]; readExtra?: string[]; full?: boolean } = {}
): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  const updates = plans.filter((p) => p.zohoId);
  const creates = plans.filter((p) => !p.zohoId);

  // Read the Zoho side of every update in one go, then send only what differs.
  const fields = new Set<string>(opts.readExtra ?? []);
  for (const p of updates) for (const k of Object.keys(p.mapped.data)) if (!k.startsWith("$")) fields.add(k);
  let theirs = new Map<string, ZohoRecord>();
  if (updates.length) {
    try {
      if (opts.full) {
        for (const p of updates) {
          const r = await getFullRecord(env.conn, zohoModule, p.zohoId!);
          if (r) theirs.set(p.zohoId!, r);
        }
      } else theirs = await getRecords(env.conn, zohoModule, updates.map((p) => p.zohoId!), [...fields]);
    } catch (err) {
      for (const p of updates) outcomes.push({ module, entityId: p.entityId, label: p.label, action: "error", zohoId: p.zohoId, reason: (err as Error).message.slice(0, 500) });
      updates.length = 0;
    }
  }
  const toUpdate: Array<{ plan: Plan; payload: ZohoRecord }> = [];
  for (const p of updates) {
    const t = theirs.get(p.zohoId!);
    if (!t) {
      outcomes.push({ module, entityId: p.entityId, label: p.label, action: "error", zohoId: p.zohoId, reason: "Not found in Zoho (deleted there?)" });
      continue;
    }
    const diff = diffFields(t, p.mapped, p.base);
    if (!Object.keys(diff).length) outcomes.push({ module, entityId: p.entityId, label: p.label, action: "unchanged", zohoId: p.zohoId });
    else toUpdate.push({ plan: p, payload: { id: p.zohoId, ...diff } });
  }

  if (env.dry) {
    for (const u of toUpdate) outcomes.push({ module, entityId: u.plan.entityId, label: u.plan.label, action: "update", zohoId: u.plan.zohoId, fields: u.payload });
    for (const c of creates) {
      opts.learn?.(env.ctx, c.row, NEW_ID);
      outcomes.push({ module, entityId: c.entityId, label: c.label, action: "create", fields: c.mapped.data });
    }
    return outcomes;
  }

  for (let i = 0; i < toUpdate.length; i += 100) {
    const chunk = toUpdate.slice(i, i + 100);
    let res;
    try {
      res = await updateRecords(env.conn, zohoModule, chunk.map((c) => c.payload));
    } catch (err) {
      res = chunk.map(() => ({ ok: false, error: (err as Error).message }));
    }
    chunk.forEach((c, j) =>
      outcomes.push(
        res[j]?.ok
          ? { module, entityId: c.plan.entityId, label: c.plan.label, action: "update", zohoId: c.plan.zohoId, fields: c.payload }
          : { module, entityId: c.plan.entityId, label: c.plan.label, action: "error", zohoId: c.plan.zohoId, fields: c.payload, reason: res[j]?.error }
      )
    );
  }
  const created: Array<{ plan: Plan; id: string }> = [];
  for (let i = 0; i < creates.length; i += 100) {
    const chunk = creates.slice(i, i + 100);
    let res;
    try {
      res = await insertRecords(env.conn, zohoModule, chunk.map((c) => c.mapped.data));
    } catch (err) {
      res = chunk.map(() => ({ ok: false, id: undefined, error: (err as Error).message }));
    }
    chunk.forEach((c, j) => {
      const r = res[j];
      if (r?.ok && r.id) {
        created.push({ plan: c, id: r.id });
        opts.learn?.(env.ctx, c.row, r.id);
        outcomes.push({ module, entityId: c.entityId, label: c.label, action: "create", zohoId: r.id, fields: c.mapped.data });
      } else {
        outcomes.push({ module, entityId: c.entityId, label: c.label, action: "error", fields: c.mapped.data, reason: r?.error ?? "No result" });
      }
    });
  }
  // A created record's Zoho id is saved at once, in its own transaction, so a
  // later failure in the tick can never make it be created twice.
  await saveOutcomes(env, module, zohoModule, outcomes);
  const went = new Set(outcomes.filter((o) => o.action === "create" || o.action === "update" || o.action === "unchanged").map((o) => o.entityId));
  await saveBase(env, module, zohoModule, plans.filter((p) => went.has(p.entityId)).map((p) => ({ id: p.entityId, base: baseOf(p.mapped) })));
  if (opts.stamp && created.length) {
    await env.db(async (tx) => {
      for (const c of created) await opts.stamp!(tx, env.tenantId, c.plan.row, c.id);
    });
  }
  // Updates of a record that came from Zoho remember its id on the record too.
  if (opts.stamp) {
    const located = plans.filter((p) => p.zohoId && !p.row.__native);
    if (located.length) {
      await env.db(async (tx) => {
        for (const p of located) await opts.stamp!(tx, env.tenantId, p.row, p.zohoId!);
      });
    }
  }
  return outcomes;
}

/**
 * An entry about a client (or lead) Zoho does not have yet — one the registrar
 * import brought, say — first puts that client there, after the same PAN /
 * mobile check, so the entry is not stuck waiting.
 */
async function ensureParties(env: Env, investorIds: Array<string | null | undefined>, leadIds: Array<string | null | undefined>): Promise<void> {
  await env.ctx.preload(investorIds, leadIds);
  for (const [m, ids, known] of [
    ["contacts", investorIds, env.ctx.contact],
    ["leads", leadIds, env.ctx.lead],
  ] as const) {
    if (!env.on(m)) continue;
    const missing = [...new Set(ids.filter((x): x is string => !!x && !known(x)))];
    if (!missing.length) continue;
    const a = sql.raw(ALIAS[m]);
    const sub: Env = { ...env, needed: true };
    const rows = await env.db(async (tx) => (await tx.execute(selectFor(m)(sub, sql`${a}.id = ANY(${uuidArray(missing)})`, 100))).rows as Row[]);
    await processSimple(sub, DEFS[m], rows);
  }
}

async function processSimple(env: Env, def: SimpleDef, rows: Row[]): Promise<void> {
  if (!rows.length) return;
  const refs = rows.map((r) => def.refs?.(r) ?? {});
  const inv = refs.flatMap((x) => x.investors ?? []);
  const lds = refs.flatMap((x) => x.leads ?? []);
  // A client's own references (family head, referrer) are linked when Zoho has them, never created for it.
  if (def.key === "contacts" || def.key === "leads") await env.ctx.preload(inv, lds);
  else await ensureParties(env, inv, lds);
  const links = await loadLinks(env, def.key, rows.map((r) => r.id));
  const bases = await loadBase(env, def.key, rows.map((r) => r.id));
  const early: Outcome[] = [];
  const plans: Plan[] = [];
  for (const r of rows) {
    const label = String(def.label(r) ?? "").slice(0, 120);
    const why = def.skip?.(r);
    if (why) {
      early.push({ module: def.key, entityId: r.id, label, action: "skip", reason: why });
      continue;
    }
    const m = def.map(r, env.ctx);
    if (!isMapped(m)) {
      early.push({ module: def.key, entityId: r.id, label, action: m.skip ? "skip" : "wait", reason: m.skip ?? m.waitFor });
      continue;
    }
    const mapped = m;
    const native = def.native?.(r) || undefined;
    let zohoId: string | undefined = links.get(r.id)?.zoho_id || native;
    r.__native = !!native || !!links.get(r.id)?.zoho_id;
    if (!zohoId) {
      const madeAfter = env.needed || new Date(r.created_at).getTime() >= env.since.getTime();
      let found: string | undefined | "ambiguous";
      try {
        found = madeAfter ? await def.duplicate?.(env, r) : await (def.locate ?? def.duplicate)?.(env, r);
      } catch (err) {
        early.push({ module: def.key, entityId: r.id, label, action: "error", reason: (err as Error).message.slice(0, 500) });
        continue;
      }
      if (found === "ambiguous") {
        early.push({ module: def.key, entityId: r.id, label, action: "skip", reason: "More than one matching Zoho record — not sent" });
        continue;
      }
      if (found) {
        zohoId = found;
        def.learn?.(env.ctx, r, found);
      } else if (!madeAfter) {
        early.push({ module: def.key, entityId: r.id, label, action: "skip", reason: "Made before the write-back started and not found in Zoho" });
        continue;
      }
    }
    plans.push({ entityId: r.id, label, row: r, mapped, zohoId, base: bases.get(r.id) });
  }
  await saveOutcomes(env, def.key, def.zohoModule, early);
  env.out.push(...early);
  env.out.push(...(await execute(env, def.key, def.zohoModule, plans, { stamp: def.stamp, learn: def.learn, readExtra: def.readExtra })));
}

// ── Business entries → MF Transaction (one Zoho record per MFT) ──────────

/**
 * Entries made since the switch-on, and imported ones a person edited or
 * cancelled since. `mft` is the Zoho number (MFT15085): from the notes, or — when
 * someone has rewritten the notes — from the link switchOn() saved.
 */
const MFT = sql.raw(`COALESCE(CASE WHEN e.notes LIKE 'Zoho MFT%' THEN split_part(e.notes, ' ', 2) END, k.meta->>'mft')`);
const ENTRY_COLS = sql.raw(`e.id, e.product_type, e.platform, e.cheque_no, e.business_date::text AS business_date, e.rm_id, e.investor_id,
           e.notes, e.status, e.transaction_type, e.business_type, e.associate_name, e.client_name, e.created_at, k.zoho_id AS link_zoho_id`);
const ENTRY_LINK = sql.raw(`LEFT JOIN zoho_sync_links k ON k.tenant_id = e.tenant_id AND k.entity_type = 'wb_business' AND k.entity_id = e.id::text`);

function businessSelect(env: Env, where: SQL, limit: number): SQL {
  const since = sql`${env.since.toISOString()}::timestamptz`;
  return sql`
    SELECT ${ENTRY_COLS}, ${MFT} AS mft, ${CUR("e")}
      FROM business_entries e ${ENTRY_LINK}
     WHERE e.tenant_id = ${env.tenantId}::uuid AND ${where}
       AND e.product_type IN ('mutual_fund', 'sif', 'pms', 'aif')
       AND (e.status IN ('confirmed', 'emailed') OR (e.status IN ('cancelled', 'rejected') AND (k.zoho_id IS NOT NULL OR ${MFT} IS NOT NULL)))
       AND (
         (${MFT} IS NULL AND (e.created_at >= ${since} OR k.zoho_id IS NOT NULL))
         OR (${MFT} IS NOT NULL AND EXISTS (
              SELECT 1 FROM audit_log a WHERE a.tenant_id = e.tenant_id AND a.entity_type = 'business_entry'
                 AND a.at >= ${since} AND a.actor_user_id IS NOT NULL
                 AND ((a.entity_id = e.id AND a.action IN ('business_entry.update', 'business_entry.cancel'))
                      OR (a.action LIKE 'business_entry.bulk_%' AND a.after->'ids' @> to_jsonb(e.id::text)))))
       )
     ORDER BY e.updated_at ${ORD(env)}, e.id ${ORD(env)} LIMIT ${limit}`;
}

async function processBusiness(env: Env, rows: Row[]): Promise<void> {
  if (!rows.length) return;
  // An imported MFT may have become two entries (mutual fund + SIF / PMS): it is sent whole.
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const key = r.mft ? `mft:${r.mft}` : r.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }
  const mftNames = [...groups.keys()].filter((k) => k.startsWith("mft:")).map((k) => k.slice(4));
  const data = await env.db(async (tx) => {
    const siblings = mftNames.length
      ? ((await tx.execute(sql`
          SELECT ${ENTRY_COLS}, ${MFT} AS mft
            FROM business_entries e ${ENTRY_LINK}
           WHERE e.tenant_id = ${env.tenantId}::uuid AND e.status IN ('confirmed', 'emailed')
             AND ${MFT} IN (SELECT jsonb_array_elements_text(${JSON.stringify(mftNames)}::jsonb))
        `)).rows as Row[])
      : [];
    const ids = [...new Set([...rows.map((r) => r.id), ...siblings.map((s) => s.id)])];
    const lines = (await tx.execute(sql`
      SELECT l.entry_id, e.product_type, l.scheme_name, l.from_scheme_name, l.txn_type, l.type_label, l.source_type, l.source_kind,
             l.amount, l.asset_class, l.from_asset_class, l.frequency, l.sip_date, l.notes, l.rta_status, l.sort_order
        FROM business_entry_lines l JOIN business_entries e ON e.id = l.entry_id
       WHERE l.tenant_id = ${env.tenantId}::uuid AND l.entry_id = ANY(${uuidArray(ids)})
    `)).rows as EntryLineRow[];
    return { siblings, lines };
  });
  for (const [key, list] of groups) {
    if (key.startsWith("mft:")) {
      const name = key.slice(4);
      for (const s of data.siblings) if (s.mft === name && !list.some((x) => x.id === s.id)) list.push(s as Row);
    }
  }
  await ensureParties(env, rows.filter((r) => !isDeadStatus(r.status)).map((r) => r.investor_id), []);
  const mainOf = (list: Row[]) => list.find((e) => e.product_type === "mutual_fund") ?? [...list].sort((a, b) => a.id.localeCompare(b.id))[0];
  const links = await loadLinks(env, "business", [...groups.values()].map((l) => mainOf(l).id));
  const bases = await loadBase(env, "business", [...groups.values()].map((l) => mainOf(l).id));
  const early: Outcome[] = [];
  const plans: Plan[] = [];
  for (const [key, list] of groups) {
    const main = mainOf(list);
    const mft = key.startsWith("mft:") ? key.slice(4) : undefined;
    const label = `${mft ?? "New entry"} · ${main.client_name ?? ""}`.slice(0, 120);
    const live = list.filter((e) => !isDeadStatus(e.status));
    if (!live.length) {
      early.push({ module: "business", entityId: main.id, label, action: "skip", zohoId: main.link_zoho_id ?? undefined, reason: `${main.status === "rejected" ? "Rejected" : "Cancelled"} in Aina — remove ${mft ?? "it"} in Zoho by hand` });
      continue;
    }
    const ids = new Set(live.map((e) => e.id));
    const m = mapMft(live as unknown as EntryRow[], data.lines.filter((l) => ids.has(l.entry_id)), env.ctx);
    if (!isMapped(m)) {
      early.push({ module: "business", entityId: main.id, label, action: m.skip ? "skip" : "wait", reason: m.skip ?? m.waitFor });
      continue;
    }
    const mapped = m;
    let zohoId = links.get(main.id)?.zoho_id || undefined;
    if (!zohoId && mft) {
      let found: string | undefined | "ambiguous";
      try {
        found = await oneId(env, `select id from MF_Transaction where Name = ${coqlString(mft)} limit 0, 2`);
      } catch (err) {
        early.push({ module: "business", entityId: main.id, label, action: "error", reason: (err as Error).message.slice(0, 500) });
        continue;
      }
      if (found === "ambiguous" || !found) {
        early.push({ module: "business", entityId: main.id, label, action: "skip", reason: found ? `Two Zoho records are ${mft}` : `${mft} not found in Zoho` });
        continue;
      }
      zohoId = found;
    }
    plans.push({ entityId: main.id, label, row: main, mapped, zohoId, base: bases.get(main.id) });
  }
  await saveOutcomes(env, "business", "MF_Transaction", early);
  env.out.push(...early);
  env.out.push(...(await execute(env, "business", "MF_Transaction", plans, { full: true })));
}

// ── SIP rejections → SIP Reject + its "SIP Rejection Details" rows ───────

/** The imported ones, and those a person recorded since the switch-on — a registrar import's carry a key of their own and stay here. */
function rejectionSelect(env: Env, where: SQL, limit: number): SQL {
  return sql`
    SELECT s.id, s.investor_id, i.name AS client_name, s.rejection_date::text AS rejection_date, s.rejection_amount,
           s.rejection_reason, s.remarks, s.scheme_name, s.recovery_status, s.assigned_rm_id, s.dedup_key,
           s.created_at, ${CUR("s")}
      FROM sip_rejections s
      LEFT JOIN investors i ON i.id = s.investor_id AND i.tenant_id = s.tenant_id
     WHERE s.tenant_id = ${env.tenantId}::uuid AND ${where}
       AND (s.dedup_key LIKE 'zoho-sr:%' OR (s.dedup_key IS NULL AND s.created_at >= ${env.since.toISOString()}::timestamptz))
     ORDER BY s.updated_at ${ORD(env)}, s.id ${ORD(env)} LIMIT ${limit}`;
}

const DETAILS = "SIP_Rejection_Details";
/** Rows sent as {id} alone stay as they are. */
const keep = (rows: ZohoRecord[]) => rows.map((d) => ({ id: String(d.id) }));

async function processRejections(env: Env, rows: Row[]): Promise<void> {
  if (!rows.length) return;
  await ensureParties(env, rows.map((r) => r.investor_id), []);
  const links = await loadLinks(env, "sip_rejections", rows.map((r) => r.id));
  const outcomes: Outcome[] = [];
  const meta = new Map<string, Record<string, unknown>>();
  const parentCache = new Map<string, ZohoRecord | null>();
  const readParent = async (id: string) => {
    if (!parentCache.has(id)) {
      parentCache.set(id, await getFullRecord(env.conn, "SIP_Reject", id));
    }
    return parentCache.get(id)!;
  };
  const write = async (r: Row, label: string, parentId: string, details: ZohoRecord[], action: "update" | "unchanged") => {
    if (action === "unchanged") {
      outcomes.push({ module: "sip_rejections", entityId: r.id, label, action, zohoId: parentId });
      return;
    }
    const payload = { id: parentId, [DETAILS]: details };
    if (env.dry) {
      outcomes.push({ module: "sip_rejections", entityId: r.id, label, action: "update", zohoId: parentId, fields: payload });
      return;
    }
    const [res] = await updateRecords(env.conn, "SIP_Reject", [payload]);
    parentCache.delete(parentId);
    outcomes.push(
      res?.ok
        ? { module: "sip_rejections", entityId: r.id, label, action: "update", zohoId: parentId, fields: payload }
        : { module: "sip_rejections", entityId: r.id, label, action: "error", zohoId: parentId, fields: payload, reason: res?.error }
    );
  };

  // Several new rejections of one client on one day are one Zoho record.
  const newGroups = new Map<string, Row[]>();
  for (const r of rows) {
    const label = `${r.client_name ?? "Client"} · ${r.scheme_name ?? ""} · ₹${zNum(r.rejection_amount) ?? 0}`.slice(0, 120);
    try {
      const imported = /^zoho-sr:(\d+)$/.exec(r.dedup_key ?? "")?.[1];
      const link = links.get(r.id);
      let parentId = link?.zoho_id || undefined;
      const group = `${r.investor_id}|${r.rejection_date}`;
      if (!parentId && imported) {
        const { rows: hit } = await coql(env.conn, `select Parent_Id from ${DETAILS} where id = ${coqlString(imported)} limit 0, 1`);
        parentId = hit[0]?.Parent_Id?.id ? String(hit[0].Parent_Id.id) : undefined;
        if (!parentId) {
          outcomes.push({ module: "sip_rejections", entityId: r.id, label, action: "skip", reason: "Its Zoho SIP Reject record was not found" });
          continue;
        }
      }
      if (!parentId) {
        // A brother rejection (same client, same day) already sent?
        const sibling = await env.db(async (tx) =>
          (await tx.execute(sql`
            SELECT zoho_id FROM zoho_sync_links WHERE tenant_id = ${env.tenantId}::uuid AND entity_type = 'wb_sip_rejections'
               AND zoho_id IS NOT NULL AND meta->>'group' = ${group} LIMIT 1
          `)).rows[0] as { zoho_id: string } | undefined
        );
        parentId = sibling?.zoho_id;
      }
      const mine = rejectionDetail(r as unknown as RejectionRow, env.ctx);
      meta.set(r.id, { group });
      if (parentId) {
        const parent = await readParent(parentId);
        if (!parent) {
          outcomes.push({ module: "sip_rejections", entityId: r.id, label, action: "error", zohoId: parentId, reason: "Not found in Zoho (deleted there?)" });
          continue;
        }
        const details: ZohoRecord[] = Array.isArray(parent[DETAILS]) ? parent[DETAILS] : [];
        const detailId = imported ?? (link?.meta?.detailId as string | undefined);
        const own =
          details.find((d) => String(d.id) === detailId) ??
          details.find((d) => (mine.Scheme_Name ? d.Scheme_Name?.id === mine.Scheme_Name.id : true) && Math.abs((Number(d.Amount) || 0) - (mine.Amount ?? 0)) < 0.5);
        if (own) {
          meta.set(r.id, { group, detailId: String(own.id) });
          const status = mine.Status ?? "Purchase not done";
          const same = norm(own.Status) === norm(status) || (!mine.Status && !norm(own.Status));
          await write(r, label, parentId, [...keep(details.filter((d) => d !== own)), { id: String(own.id), Status: status }], same ? "unchanged" : "update");
        } else if (!imported) {
          await write(r, label, parentId, [...keep(details), mine], "update");
        } else {
          outcomes.push({ module: "sip_rejections", entityId: r.id, label, action: "skip", reason: "Its row is no longer on the Zoho record" });
        }
        continue;
      }
      if (new Date(r.created_at).getTime() < env.since.getTime()) {
        outcomes.push({ module: "sip_rejections", entityId: r.id, label, action: "skip", reason: "Made before the write-back started and not found in Zoho" });
        continue;
      }
      if (!newGroups.has(group)) newGroups.set(group, []);
      newGroups.get(group)!.push(r);
    } catch (err) {
      outcomes.push({ module: "sip_rejections", entityId: r.id, label, action: "error", reason: (err as Error).message.slice(0, 500) });
    }
  }
  for (const [group, list] of newGroups) {
    const first = list[0];
    const label = `${first.client_name ?? "Client"} · ${first.rejection_date}`;
    const parent = mapRejectionParent(first as unknown as RejectionRow, env.ctx);
    if (!isMapped(parent)) {
      for (const r of list) outcomes.push({ module: "sip_rejections", entityId: r.id, label, action: parent.skip ? "skip" : "wait", reason: parent.skip ?? parent.waitFor });
      continue;
    }
    const data = { ...parent.data, [DETAILS]: list.map((r) => rejectionDetail(r as unknown as RejectionRow, env.ctx)) };
    if (env.dry) {
      for (const r of list) outcomes.push({ module: "sip_rejections", entityId: r.id, label, action: "create", fields: data });
      continue;
    }
    const [res] = await insertRecords(env.conn, "SIP_Reject", [data]);
    for (const r of list) {
      meta.set(r.id, { group });
      outcomes.push(
        res?.ok
          ? { module: "sip_rejections", entityId: r.id, label, action: "create", zohoId: res.id, fields: data }
          : { module: "sip_rejections", entityId: r.id, label, action: "error", fields: data, reason: res?.error }
      );
    }
  }
  await saveOutcomes(env, "sip_rejections", "SIP_Reject", outcomes, meta);
  env.out.push(...outcomes);
}

// ── One module: cursor slice + retries ───────────────────────────────────

function selectFor(m: WbModule): (env: Env, where: SQL, limit: number) => SQL {
  if (m === "business") return businessSelect;
  if (m === "sip_rejections") return rejectionSelect;
  return DEFS[m].select;
}
const ALIAS: Record<WbModule, string> = {
  contacts: "i", leads: "d", meetings: "m", tasks: "t", calls: "c", business: "e", sip_rejections: "s", risk_profiles: "p", brokerage: "b",
};

async function processRows(env: Env, m: WbModule, rows: Row[]) {
  if (m === "business") return processBusiness(env, rows);
  if (m === "sip_rejections") return processRejections(env, rows);
  return processSimple(env, DEFS[m], rows);
}

function cursorWhere(m: WbModule, cursor: string | undefined): SQL {
  const a = sql.raw(ALIAS[m]);
  const [at, id] = (cursor ?? "").split("|");
  // A few seconds behind: a save still committing has an older updated_at, and
  // the cursor must not pass it.
  const settled = sql`${a}.updated_at <= clock_timestamp() - make_interval(secs => ${LAG_SECONDS()}::int)`;
  if (!at) return settled;
  return sql`(${a}.updated_at, ${a}.id) > (${at}::timestamptz, ${id || ZERO_UUID}::uuid) AND ${settled}`;
}

async function runModule(env: Env, m: WbModule, cursor: string | undefined): Promise<string | undefined> {
  const select = selectFor(m);
  const rows = await env.db(async (tx) => (await tx.execute(select(env, cursorWhere(m, cursor), BATCH))).rows as Row[]);
  // Failed / waiting rows, tried again with a growing pause (10 min × attempts).
  const retryIds = env.dry
    ? []
    : await env.db(async (tx) =>
        ((await tx.execute(sql`
          SELECT entity_id FROM zoho_sync_links
           WHERE tenant_id = ${env.tenantId}::uuid AND entity_type = ${ENTITY(m)} AND status IN ('error', 'pending')
             AND attempts < 8 AND updated_at < now() - make_interval(mins => 10 * GREATEST(attempts, 1))
           ORDER BY updated_at LIMIT 20
        `)).rows as Array<{ entity_id: string }>).map((r) => r.entity_id)
      );
  const fresh = new Set(rows.map((r) => r.id));
  const retryRows = retryIds.filter((id) => !fresh.has(id)).length
    ? await env.db(async (tx) => {
        const a = sql.raw(ALIAS[m]);
        const ids = retryIds.filter((id) => !fresh.has(id));
        return (await tx.execute(select(env, sql`${a}.id = ANY(${uuidArray(ids)})`, 20))).rows as Row[];
      })
    : [];
  await processRows(env, m, [...rows, ...retryRows]);
  const last = rows[rows.length - 1];
  return last ? `${last.cur_at}|${last.id}` : cursor;
}

async function makeEnv(tenantId: string, conn: ZohoConnection, cfg: WritebackConfig, db: RunDb, dry: boolean): Promise<Env> {
  const since = new Date(cfg.since ?? Date.now());
  const base = { tenantId, conn, db };
  const [users, schemes] = await Promise.all([loadUsers(base), loadSchemes(base)]);
  return { tenantId, conn, since, db, dry, on: (m) => moduleOn(cfg, m), ctx: new Resolver(base, users, schemes), out: [] };
}

/**
 * One tick for one firm: claim the lease, run every switched-on module from
 * its cursor, save the cursors. Clients and leads go first, so a meeting or
 * task about a client created this tick finds the client's new Zoho id.
 */
export async function runWriteback(tenantId: string, conn: ZohoConnection, db: RunDb): Promise<{ sent: number; failed: number; waiting: number; unchanged: number } | null> {
  const cfg = await db((tx) => claimLease(tx, tenantId));
  if (!cfg) return null;
  let env: Env;
  const cursors: Record<string, string> = {};
  try {
    env = await makeEnv(tenantId, conn, cfg, db, false);
    if (cfg.cursors.baseline !== cfg.since) {
      await takeBaseline(env);
      await db((tx) => saveCursor(tx, tenantId, "baseline", cfg.since ?? ""));
    }
    if (moduleOn(cfg, "meetings") && cfg.cursors.meetingsPaired !== cfg.since) {
      await prelinkMeetings(env);
      cursors.meetingsPaired = cfg.since ?? "";
    }
  } catch (err) {
    // Zoho cannot be reached, or the connection was revoked: nothing is marked
    // failed and no cursor moves, so everything goes once it is back.
    const error = (err as Error).message.slice(0, 300);
    console.error(`[zoho-writeback] ${tenantId}: ${error}`);
    const none = { sent: 0, failed: 0, waiting: 0, unchanged: 0 };
    await db((tx) => finishRun(tx, tenantId, {}, { ...none, error }));
    return none;
  }
  for (const m of WB_MODULES) {
    if (!moduleOn(cfg, m)) continue;
    try {
      const next = await runModule(env, m, cfg.cursors[m]);
      if (next) cursors[m] = next;
    } catch (err) {
      // One module failing must not stop the rest; its cursor stays, so it retries.
      console.error(`[zoho-writeback] ${tenantId} ${m}:`, (err as Error).message);
    }
  }
  const summary = {
    sent: env.out.filter((o) => o.action === "create" || o.action === "update").length,
    failed: env.out.filter((o) => o.action === "error").length,
    waiting: env.out.filter((o) => o.action === "wait").length,
    unchanged: env.out.filter((o) => o.action === "unchanged").length,
  };
  await db((tx) => finishRun(tx, tenantId, cursors, summary));
  if (summary.sent || summary.failed) console.log(`[zoho-writeback] tenant ${tenantId}:`, JSON.stringify(summary));
  return summary;
}

/** Before the first switch-on there is no start moment: the preview looks at the last seven days. */
const previewSince = (cfg: WritebackConfig): WritebackConfig => (cfg.since ? cfg : { ...cfg, since: new Date(Date.now() - 7 * 86_400_000).toISOString() });

/**
 * Preview: what the write-back WOULD send for each module's latest changes —
 * Zoho is read (to compare), never written. For checking the mapping on live
 * records before switching on.
 */
export async function previewWriteback(tenantId: string, conn: ZohoConnection, db: RunDb, cfg: WritebackConfig, perModule = 5): Promise<Outcome[]> {
  const env = await makeEnv(tenantId, conn, previewSince(cfg), db, true);
  for (const m of WB_MODULES) {
    if (!moduleOn(cfg, m)) continue;
    try {
      const rows = await db(async (tx) => (await tx.execute(selectFor(m)(env, sql`true`, perModule))).rows as Row[]);
      await processRows(env, m, rows.reverse());
    } catch (err) {
      env.out.push({ module: m, entityId: "", label: "", action: "error", reason: (err as Error).message.slice(0, 500) });
    }
  }
  return env.out;
}

/** Send one record now — the live test on a record the firm picked, before the switch. */
export async function sendOne(tenantId: string, conn: ZohoConnection, db: RunDb, cfg: WritebackConfig, m: WbModule, id: string): Promise<Outcome[]> {
  const env = await makeEnv(tenantId, conn, previewSince(cfg), db, false);
  const a = sql.raw(ALIAS[m]);
  const rows = await db(async (tx) => (await tx.execute(selectFor(m)(env, sql`${a}.id = ${id}::uuid`, 1))).rows as Row[]);
  if (!rows.length) return [{ module: m, entityId: id, label: "", action: "skip", reason: "This record is not one the write-back sends" }];
  await processRows(env, m, rows);
  return env.out;
}
