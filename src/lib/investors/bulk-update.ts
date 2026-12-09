/**
 * "Update a field" for many clients — SERVER-ONLY (imports DB).
 *
 * Validates the value against the field registry (lib/investors/bulk-fields),
 * snapshots each client's CURRENT value of that field, then applies one
 * set-based UPDATE. The snapshot goes into the audit row, so a mistaken mass
 * update can be traced and put back client by client.
 *
 * Like the other bulk actions, this writes no investor.updated events: a mass
 * edit of thousands of clients must not fire thousands of automations.
 */
import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { BULK_FIELD_BY_KEY, BULK_TEXT_MAX, type BulkField } from "./bulk-fields";
import { resolveCategory } from "./client-categories-server";
import { cleanTypeDetails, singleHoldingOnly, type ClientTypeDetails } from "./client-types";
import { applyInactive } from "./demise";
import { setFamilyRmFromClient } from "@/lib/families/head-rm";
import { applyFamilySharedDetails } from "@/lib/families/shared-details";

export class BulkFieldError extends Error {
  status = 400;
}

/** Plain columns: registry key → investors column. */
const COLUMN: Record<string, string> = {
  rm: "rm_id",
  branch: "branch_id",
  status: "status",
  segment: "segment_tag",
  category: "client_category",
  investorType: "investor_category",
  residency: "residency_status",
  tier: "service_tier",
  statementCadence: "statement_cadence",
  language: "language_pref",
  nextReview: "next_review_at",
  onboardedAt: "onboarded_at",
  occupation: "occupation",
  incomeRange: "income_range",
  taxStatus: "tax_status",
};

const ADDRESS_KEYS = new Set(["city", "state", "country"]);
const REVIEW_MONTHS: Record<string, number> = { monthly: 1, quarterly: 3, half_yearly: 6, annual: 12 };

/** Validate and normalise; returns the value to write (null = clear). */
async function normalise(tx: Tx, tenantId: string, f: BulkField, raw: unknown): Promise<string | null> {
  if (raw === null || raw === undefined) {
    if (!f.nullable) throw new BulkFieldError(`${f.label} can't be left empty.`);
    return null;
  }
  if (typeof raw !== "string") throw new BulkFieldError("Invalid value.");
  const v = raw.trim();
  switch (f.kind) {
    case "enum":
      // The client category is the firm's own list (Master settings), not the registry's four letters.
      if (f.key === "category") {
        try {
          return await resolveCategory(tx, v);
        } catch (e) {
          throw new BulkFieldError(e instanceof Error ? e.message : "Choose a client category from the list.");
        }
      }
      if (!f.options?.some((o) => o.value === v)) throw new BulkFieldError(`Choose a ${f.label.toLowerCase()} from the list.`);
      return v;
    case "date": {
      const ok = /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime());
      if (!ok) throw new BulkFieldError("Enter a valid date.");
      return v;
    }
    case "branch": {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) throw new BulkFieldError("Choose a branch.");
      const found = await tx.execute(sql`SELECT 1 FROM branches WHERE id = ${v}::uuid AND tenant_id = ${tenantId}::uuid LIMIT 1`);
      if (found.rows.length === 0) throw new BulkFieldError("That branch is not in this firm.");
      return v;
    }
    case "rm": {
      // A stranger's uuid would orphan the clients under someone who can't see
      // them, and an offboarded person has no desk to see them on.
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) throw new BulkFieldError("Choose a relationship manager.");
      const found = await tx.execute(sql`
        SELECT 1 FROM users WHERE id = ${v}::uuid AND tenant_id = ${tenantId}::uuid AND status = 'active' LIMIT 1
      `);
      if (found.rows.length === 0) throw new BulkFieldError("That person is not an active member of this firm.");
      return v;
    }
    case "text":
    case "tag":
      if (!v) throw new BulkFieldError(f.nullable ? `Enter a ${f.label.toLowerCase()}, or choose to clear it.` : "Enter a tag.");
      if (v.length > BULK_TEXT_MAX) throw new BulkFieldError(`Keep it under ${BULK_TEXT_MAX} characters.`);
      return v;
  }
}

/** The SQL that reads the field's current value (for the audit snapshot). */
function currentValueSql(key: string): SQL {
  if (COLUMN[key]) return sql.raw(`${COLUMN[key]}::text`);
  if (ADDRESS_KEYS.has(key)) return sql.raw(`address->>'${key}'`);
  if (key === "reviewFrequency") return sql.raw(`jsonb_build_object('review_frequency', review_frequency, 'review_frequency_days', review_frequency_days, 'next_review_at', next_review_at)::text`);
  if (key === "tagAdd" || key === "tagRemove") return sql.raw(`tags::text`);
  throw new BulkFieldError("Unknown field.");
}

/** The SET clause for the field. `v` is already validated. */
function setSql(key: string, v: string | null): SQL {
  if (key === "branch") return sql`branch_id = ${v}::uuid`;
  if (key === "rm") return sql`rm_id = ${v}::uuid`;
  if (key === "nextReview") return sql`next_review_at = ${v}::date::timestamptz`;
  if (key === "onboardedAt") return sql`onboarded_at = ${v}::date::timestamptz`;
  if (COLUMN[key]) return sql`${sql.raw(COLUMN[key])} = ${v}`;
  if (ADDRESS_KEYS.has(key)) {
    // Only this key of the jsonb address changes; line1 / pincode etc. stay.
    return v == null
      ? sql`address = CASE WHEN address IS NULL THEN NULL ELSE address - ${key}::text END`
      : sql`address = jsonb_set(COALESCE(address, '{}'::jsonb), ${`{${key}}`}::text[], to_jsonb(${v}::text), true)`;
  }
  if (key === "reviewFrequency") {
    if (v == null) return sql`review_frequency = NULL`;
    // Mirrors computeNextReview(): the preset replaces any custom day count,
    // and the next review runs from the client's own last review (else
    // onboarding, else today).
    const months = REVIEW_MONTHS[v];
    return sql`review_frequency = ${v}, review_frequency_days = NULL,
      next_review_at = COALESCE(last_review_at, onboarded_at, now()) + make_interval(months => ${months}::int)`;
  }
  if (key === "tagAdd") {
    return sql`tags = CASE WHEN COALESCE(tags, '[]'::jsonb) @> jsonb_build_array(${v}::text)
      THEN tags ELSE COALESCE(tags, '[]'::jsonb) || jsonb_build_array(${v}::text) END`;
  }
  if (key === "tagRemove") return sql`tags = COALESCE(tags, '[]'::jsonb) - ${v}::text`;
  throw new BulkFieldError("Unknown field.");
}

/**
 * What the family owns is not the member's to edit (the investor PATCH's rule,
 * lib/families/shared-details.ts): a family with a review frequency sets it for
 * everyone in it, and a member's address is the head's when the head has one.
 * Such clients are left out of the bulk update and counted as skipped.
 */
function familyOwnsSql(key: string): SQL | null {
  if (key === "reviewFrequency") {
    return sql`EXISTS (SELECT 1 FROM families f
      WHERE f.id = investors.family_id AND f.tenant_id = investors.tenant_id AND f.review_frequency IS NOT NULL)`;
  }
  if (ADDRESS_KEYS.has(key)) {
    return sql`EXISTS (SELECT 1 FROM families f
      JOIN investors h ON h.id = f.primary_investor_id AND h.tenant_id = f.tenant_id
                      AND h.deleted_at IS NULL AND h.merged_into_id IS NULL
     WHERE f.id = investors.family_id AND f.tenant_id = investors.tenant_id
       AND f.primary_investor_id IS DISTINCT FROM investors.id
       AND jsonb_typeof(h.address) = 'object'
       AND EXISTS (SELECT 1 FROM jsonb_each_text(h.address) e WHERE btrim(COALESCE(e.value, '')) <> ''))`;
  }
  return null;
}

export async function applyBulkField(
  tx: Tx,
  args: { tenantId: string; ids: string[]; field: string; value: unknown; actorUserId?: string | null }
): Promise<{ updated: number; skipped: number; value: string | null; before: Record<string, string | null> }> {
  const f = BULK_FIELD_BY_KEY.get(args.field);
  if (!f) throw new BulkFieldError("That field can't be updated in bulk.");
  const value = await normalise(tx, args.tenantId, f, args.value);
  const actorUserId = args.actorUserId ?? null;

  // Tenant predicate as defence-in-depth (RLS already scopes); clients in the
  // Trash are never touched, nor a member whose family owns the field.
  const owned = familyOwnsSql(f.key);
  const scope = sql`tenant_id = ${args.tenantId}::uuid AND deleted_at IS NULL
    AND id IN (${sql.join(args.ids.map((id) => sql`${id}::uuid`), sql`, `)})`;
  const target = owned ? sql`${scope} AND NOT ${owned}` : scope;

  const beforeRows = (await tx.execute(sql`
    SELECT id, ${currentValueSql(f.key)} AS v, status, merged_into_id, type_details FROM investors WHERE ${scope}
  `)).rows as Array<{ id: string; v: string | null; status: string | null; merged_into_id: string | null; type_details: unknown }>;

  const res = await tx.execute(sql`
    UPDATE investors SET ${setSql(f.key, value)}, updated_at = now()
     WHERE ${target}
    RETURNING id
  `);
  const updatedIds = (res.rows as Array<{ id: string }>).map((r) => String(r.id));
  const was = new Map(beforeRows.map((r) => [String(r.id), r]));

  // What the same change does on the client's own record (investors/[id] PATCH):
  if (f.key === "investorType" && value) {
    // The type decides what the record holds: its details cleaned to the
    // type, the minor flag, and single holding where joint is not allowed.
    // Nominees already on file are left alone, as the PATCH does.
    for (const id of updatedIds) {
      const details = cleanTypeDetails(value, (was.get(id)?.type_details ?? null) as ClientTypeDetails | null);
      await tx.execute(sql`
        UPDATE investors SET type_details = ${JSON.stringify(details)}::jsonb, is_minor = ${value === "minor"},
               ${singleHoldingOnly(value) ? sql`mode_of_holding = 'Single',` : sql``} updated_at = now()
         WHERE id = ${id}::uuid AND tenant_id = ${args.tenantId}::uuid`);
    }
  }
  if (f.key === "status" && value === "inactive") {
    // Marked Inactive: the client's SIPs stop and pending orders are cancelled.
    for (const id of updatedIds) {
      const b = was.get(id);
      if (b && b.status !== "inactive" && !b.merged_into_id) {
        await applyInactive(tx, { tenantId: args.tenantId, investorId: id, actorUserId });
      }
    }
  }
  if (f.key === "rm" && value && updatedIds.length) {
    // A family has one RM: a new RM on any member is the whole family's
    // (as bulk "Assign RM" does). Once per family is enough.
    const perFamily = (await tx.execute(sql`
      SELECT DISTINCT ON (family_id) id FROM investors
       WHERE tenant_id = ${args.tenantId}::uuid AND family_id IS NOT NULL
         AND id IN (${sql.join(updatedIds.map((id) => sql`${id}::uuid`), sql`, `)})
       ORDER BY family_id, id`)).rows as Array<{ id: string }>;
    for (const r of perFamily) {
      await setFamilyRmFromClient(tx, { tenantId: args.tenantId, investorId: String(r.id), rmId: value, actorUserId });
    }
  }
  if (ADDRESS_KEYS.has(f.key) && updatedIds.length) {
    // A head's new address is every member's new address.
    const headed = (await tx.execute(sql`
      SELECT id FROM families
       WHERE tenant_id = ${args.tenantId}::uuid
         AND primary_investor_id IN (${sql.join(updatedIds.map((id) => sql`${id}::uuid`), sql`, `)})`)).rows as Array<{ id: string }>;
    for (const fam of headed) {
      await applyFamilySharedDetails(tx, {
        tenantId: args.tenantId, familyId: String(fam.id), actorUserId, reason: "head_address_changed",
      });
    }
  }

  return {
    updated: updatedIds.length,
    skipped: beforeRows.length - updatedIds.length,
    value,
    before: Object.fromEntries(beforeRows.map((r) => [String(r.id), r.v ?? null])),
  };
}
