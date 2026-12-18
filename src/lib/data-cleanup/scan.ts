/**
 * Data clean-up — scan, apply, undo. SERVER-ONLY.
 *
 * The scan runs the pure rules (rules.ts) over every live client and lead the
 * viewer can see, and returns two lists: FIXES the firm can apply, and FLAGS a
 * person has to look at. Nothing is written by a scan.
 *
 * Apply never trusts the browser's "after" value: it re-reads the field and
 * re-runs the rule, so a record edited since the scan is fixed from what it
 * holds now (or skipped when there is nothing left to fix). Every change is
 * kept in data_fixes (migration 0375) with what was there before, and a batch
 * can be undone — field by field, and only where the field still holds what
 * the clean-up wrote.
 *
 * Writes bump updated_at, so anything that tracks edits (the Zoho write-back)
 * sees them like any other edit.
 */
import { randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { aliveClient } from "@/lib/metrics/scope";
import { clientTypeDef } from "@/lib/investors/client-types";
import { recordAudit } from "@/lib/audit";
import { cleanCity, cleanEmail, cleanName, cleanPhone, cleanState, isFix, isFlag, phoneKey, type Suggestion } from "./rules";

export type SubjectType = "investor" | "lead";
export type FixField = "name" | "email" | "alt_email" | "phone" | "alt_phone" | "whatsapp_phone" | "city" | "state";

export const FIELD_LABEL: Record<FixField, string> = {
  name: "Name",
  email: "Email",
  alt_email: "Other email",
  phone: "Mobile",
  alt_phone: "Other phone",
  whatsapp_phone: "WhatsApp number",
  city: "City",
  state: "State",
};

/** Which group of the page a field belongs to. */
export const FIELD_GROUP: Record<FixField, "email" | "phone" | "name" | "address"> = {
  name: "name",
  email: "email",
  alt_email: "email",
  phone: "phone",
  alt_phone: "phone",
  whatsapp_phone: "phone",
  city: "address",
  state: "address",
};

/** The fields each subject has, and the column (or address key) holding each. */
const INVESTOR_FIELDS: FixField[] = ["name", "email", "phone", "alt_phone", "whatsapp_phone", "city", "state"];
const LEAD_FIELDS: FixField[] = ["name", "email", "alt_email", "phone", "alt_phone", "city"];

export type CleanupRow = {
  subjectType: SubjectType;
  id: string;
  label: string;
  field: FixField;
  before: string;
  after: string | null; // null = a flag (no safe fix)
  why: string;
};

type RawRecord = {
  id: string;
  name: string | null;
  category: string | null;
  placeholder: boolean;
  values: Partial<Record<FixField, string | null>>;
};

function ruleFor(field: FixField, rec: Pick<RawRecord, "category" | "placeholder">, subject: SubjectType, value: string | null | undefined): Suggestion {
  switch (field) {
    case "name": {
      // A registrar placeholder's name is rewritten by every import — leave it.
      if (rec.placeholder) return null;
      const kind = subject === "lead" ? "person" : clientTypeDef(rec.category ?? "individual").kind;
      return cleanName(value, kind === "person" || kind === "minor");
    }
    case "email":
    case "alt_email":
      return cleanEmail(value);
    case "phone":
    case "alt_phone":
    case "whatsapp_phone":
      return cleanPhone(value);
    case "city":
      return cleanCity(value);
    case "state":
      return cleanState(value);
  }
}

async function loadInvestors(tx: Tx, scope: SQL, ids?: string[], lock = false): Promise<RawRecord[]> {
  const r = await tx.execute(sql`
    SELECT i.id, i.name, i.investor_category AS category, (i.rta_nopan_key IS NOT NULL) AS placeholder,
           i.email, i.phone, i.alternate_phone, i.whatsapp_phone,
           i.address->>'city' AS city, i.address->>'state' AS state
    FROM investors i
    WHERE ${aliveClient("i")} AND (${scope})
      ${ids ? sql`AND i.id IN (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})` : sql``}
    ${lock ? sql`FOR UPDATE OF i` : sql``}
  `);
  type InvRow = { id: string; name: string | null; category: string | null; placeholder: boolean; email: string | null; phone: string | null; alternate_phone: string | null; whatsapp_phone: string | null; city: string | null; state: string | null };
  return (r.rows as InvRow[]).map((x) => ({
    id: x.id,
    name: x.name,
    category: x.category,
    placeholder: !!x.placeholder,
    values: {
      name: x.name,
      email: x.email,
      phone: x.phone,
      alt_phone: x.alternate_phone,
      whatsapp_phone: x.whatsapp_phone,
      city: x.city,
      state: x.state,
    },
  }));
}

async function loadLeads(tx: Tx, scope: SQL, ids?: string[], lock = false): Promise<RawRecord[]> {
  const r = await tx.execute(sql`
    SELECT l.id, l.name, l.email, l.alt_email, l.phone, l.alt_phone, l.city
    FROM leads l
    WHERE l.lost_reason IS DISTINCT FROM '__deleted__' AND (${scope})
      ${ids ? sql`AND l.id IN (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})` : sql``}
    ${lock ? sql`FOR UPDATE OF l` : sql``}
  `);
  type LeadRow = { id: string; name: string | null; email: string | null; alt_email: string | null; phone: string | null; alt_phone: string | null; city: string | null };
  return (r.rows as LeadRow[]).map((x) => ({
    id: x.id,
    name: x.name,
    category: null,
    placeholder: false,
    values: { name: x.name, email: x.email, alt_email: x.alt_email, phone: x.phone, alt_phone: x.alt_phone, city: x.city },
  }));
}

export type ScanScope = { investors: SQL | null; leads: SQL | null };

export type ScanResult = {
  fixes: CleanupRow[];
  flags: CleanupRow[];
  scanned: { investors: number; leads: number };
};

function evaluate(subject: SubjectType, recs: RawRecord[], fields: FixField[], out: ScanResult) {
  for (const rec of recs) {
    for (const f of fields) {
      const v = rec.values[f];
      if (v == null || v === "") continue;
      const s = ruleFor(f, rec, subject, v);
      if (!s) continue;
      const row = { subjectType: subject, id: rec.id, label: rec.name || "(no name)", field: f, before: v };
      if (isFix(s)) out.fixes.push({ ...row, after: s.fix, why: s.why });
      else if (isFlag(s)) out.flags.push({ ...row, after: null, why: s.why });
    }
  }
}

export async function scanCleanup(tx: Tx, scope: ScanScope): Promise<ScanResult> {
  const out: ScanResult = { fixes: [], flags: [], scanned: { investors: 0, leads: 0 } };
  if (scope.investors) {
    const recs = await loadInvestors(tx, scope.investors);
    out.scanned.investors = recs.length;
    evaluate("investor", recs, INVESTOR_FIELDS, out);
  }
  if (scope.leads) {
    const recs = await loadLeads(tx, scope.leads);
    out.scanned.leads = recs.length;
    evaluate("lead", recs, LEAD_FIELDS, out);
  }
  const order = (a: CleanupRow, b: CleanupRow) => a.field.localeCompare(b.field) || a.label.localeCompare(b.label);
  out.fixes.sort(order);
  out.flags.sort(order);
  return out;
}

// ─────────────────────────── apply ───────────────────────────

export type ApplyItem = { subjectType: SubjectType; id: string; field: FixField };

const INVESTOR_COLUMN: Partial<Record<FixField, string>> = {
  name: "name",
  email: "email",
  phone: "phone",
  alt_phone: "alternate_phone",
  whatsapp_phone: "whatsapp_phone",
};
const LEAD_COLUMN: Partial<Record<FixField, string>> = {
  name: "name",
  email: "email",
  alt_email: "alt_email",
  phone: "phone",
  alt_phone: "alt_phone",
  city: "city",
};

async function writeField(tx: Tx, tenantId: string, subject: SubjectType, id: string, field: FixField, value: string | null) {
  if (subject === "investor") {
    if (field === "city" || field === "state") {
      await tx.execute(sql`
        UPDATE investors SET address = jsonb_set(COALESCE(address, '{}'::jsonb), ${`{${field}}`}::text[], to_jsonb(${value}::text)), updated_at = now()
        WHERE tenant_id = ${tenantId} AND id = ${id}::uuid`);
      return;
    }
    const col = INVESTOR_COLUMN[field];
    if (!col) return;
    await tx.execute(sql`UPDATE investors SET ${sql.raw(col)} = ${value}, updated_at = now() WHERE tenant_id = ${tenantId} AND id = ${id}::uuid`);
    return;
  }
  const col = LEAD_COLUMN[field];
  if (!col) return;
  // The leads table keeps a matching key beside phone and email.
  const extra =
    field === "phone" ? sql`, phone_normalized = ${phoneKey(value)}` : field === "email" ? sql`, email_normalized = ${value ? value.trim().toLowerCase() : null}` : sql``;
  await tx.execute(sql`UPDATE leads SET ${sql.raw(col)} = ${value}${extra}, updated_at = now() WHERE tenant_id = ${tenantId} AND id = ${id}::uuid`);
}

export type ApplyResult = { batchId: string | null; applied: number; skipped: number };

/**
 * Applies the given fixes. Each one is re-checked against the record as it is
 * now; `scope` is the viewer's access, so an id outside it is simply not found.
 */
export async function applyCleanup(
  tx: Tx,
  opts: { tenantId: string; userId: string; scope: ScanScope; items: ApplyItem[] }
): Promise<ApplyResult> {
  const batchId = randomUUID();
  let applied = 0;
  let skipped = 0;
  const bySubject = { investor: new Map<string, FixField[]>(), lead: new Map<string, FixField[]>() };
  for (const it of opts.items) {
    const m = bySubject[it.subjectType];
    if (!m) continue;
    m.set(it.id, [...(m.get(it.id) ?? []), it.field]);
  }
  for (const subject of ["investor", "lead"] as const) {
    const m = bySubject[subject];
    const scope = subject === "investor" ? opts.scope.investors : opts.scope.leads;
    if (!m.size || !scope) {
      for (const f of m.values()) skipped += f.length;
      continue;
    }
    const ids = [...m.keys()];
    const recs: RawRecord[] = [];
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      // Locked, so two clean-ups running at once cannot both fix (and record) the same field.
      recs.push(...(subject === "investor" ? await loadInvestors(tx, scope, part, true) : await loadLeads(tx, scope, part, true)));
    }
    const found = new Map(recs.map((r) => [r.id, r]));
    for (const [id, fields] of m) {
      const rec = found.get(id);
      if (!rec) {
        skipped += fields.length;
        continue;
      }
      const changes: Array<{ field: FixField; before: string; after: string }> = [];
      for (const field of new Set(fields)) {
        const before = rec.values[field];
        const s = before ? ruleFor(field, rec, subject, before) : null;
        if (!before || !isFix(s)) {
          skipped++;
          continue;
        }
        await writeField(tx, opts.tenantId, subject, id, field, s.fix);
        changes.push({ field, before, after: s.fix });
      }
      if (!changes.length) continue;
      applied += changes.length;
      await tx.execute(sql`
        INSERT INTO data_fixes (tenant_id, batch_id, subject_type, subject_id, field, before_value, after_value, applied_by)
        VALUES ${sql.join(
          changes.map((c) => sql`(${opts.tenantId}::uuid, ${batchId}::uuid, ${subject}, ${id}::uuid, ${c.field}, ${c.before}, ${c.after}, ${opts.userId}::uuid)`),
          sql`, `
        )}`);
      await recordAudit(tx, {
        tenantId: opts.tenantId,
        actorUserId: opts.userId,
        action: `${subject}.data_cleanup`,
        entityType: subject,
        entityId: id,
        before: Object.fromEntries(changes.map((c) => [c.field, c.before])),
        after: Object.fromEntries(changes.map((c) => [c.field, c.after])),
        meta: { batchId },
      });
    }
  }
  return { batchId: applied ? batchId : null, applied, skipped };
}

// ─────────────────────────── history / undo ───────────────────────────

export type FixBatch = { batchId: string; at: string; by: string | null; count: number; undone: number };

export async function recentBatches(tx: Tx, tenantId: string, limit = 10): Promise<FixBatch[]> {
  const r = await tx.execute(sql`
    SELECT f.batch_id, MIN(f.applied_at) AS at, MAX(u.name) AS by, COUNT(*)::int AS count,
           COUNT(*) FILTER (WHERE f.undone_at IS NOT NULL)::int AS undone
    FROM data_fixes f LEFT JOIN users u ON u.id = f.applied_by
    WHERE f.tenant_id = ${tenantId}
    GROUP BY f.batch_id
    ORDER BY MIN(f.applied_at) DESC
    LIMIT ${limit}`);
  return (r.rows as Array<{ batch_id: string; at: string | Date; by: string | null; count: number; undone: number }>).map((x) => ({ batchId: x.batch_id, at: new Date(x.at).toISOString(), by: x.by ?? null, count: x.count, undone: x.undone }));
}

/** Puts back what a batch changed — only where the field still holds what the clean-up wrote. */
export async function undoBatch(
  tx: Tx,
  opts: { tenantId: string; userId: string; batchId: string; scope: ScanScope }
): Promise<{ restored: number; kept: number }> {
  const r = await tx.execute(sql`
    SELECT id, subject_type, subject_id, field, before_value, after_value
    FROM data_fixes WHERE tenant_id = ${opts.tenantId} AND batch_id = ${opts.batchId}::uuid AND undone_at IS NULL
    FOR UPDATE`);
  let restored = 0;
  let kept = 0;
  for (const row of r.rows as Array<{ id: string; subject_type: string; subject_id: string; field: FixField; before_value: string | null; after_value: string | null }>) {
    const subject = row.subject_type as SubjectType;
    const scope = subject === "investor" ? opts.scope.investors : opts.scope.leads;
    const recs = scope ? (subject === "investor" ? await loadInvestors(tx, scope, [row.subject_id], true) : await loadLeads(tx, scope, [row.subject_id], true)) : [];
    const now = recs[0]?.values[row.field as FixField];
    if (!recs[0] || now !== row.after_value) {
      kept++;
      continue;
    }
    await writeField(tx, opts.tenantId, subject, row.subject_id, row.field, row.before_value);
    await tx.execute(sql`UPDATE data_fixes SET undone_at = now(), undone_by = ${opts.userId}::uuid WHERE id = ${row.id}::uuid`);
    restored++;
  }
  if (restored) {
    await recordAudit(tx, {
      tenantId: opts.tenantId,
      actorUserId: opts.userId,
      action: "data_cleanup.undo",
      entityType: "data_fixes",
      meta: { batchId: opts.batchId, restored, kept },
    });
  }
  return { restored, kept };
}
