/**
 * Add, rename and delete a company on Settings → Company master. Every write is
 * audited. A rename is carried to the Agency Master (agencies hold the name);
 * a delete leaves their name as written. Policies are never touched.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { insuranceAgencies, masterValues } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { recordAudit } from "@/lib/audit";
import { slugKey } from "@/lib/business/dropdowns";
import { COMPANY_SECTIONS, sectionLabel, sectionOfType, type Company, type CompanySection } from "./entry";

const fail = (message: string, status: number) => Object.assign(new Error(message), { status });

const TYPES = COMPANY_SECTIONS.map((s) => s.masterType);
const typeOf = (section: CompanySection) => COMPANY_SECTIONS.find((s) => s.value === section)!.masterType;

export async function listCompanies(tx: Tx, tenantId: string): Promise<Company[]> {
  const rows = await tx
    .select({ id: masterValues.id, name: masterValues.label, type: masterValues.masterType })
    .from(masterValues)
    .where(and(eq(masterValues.tenantId, tenantId), inArray(masterValues.masterType, TYPES), eq(masterValues.isActive, true)))
    .orderBy(asc(sql`lower(${masterValues.label})`))
    .limit(5000);
  return rows.map((r) => ({ id: r.id, name: r.name, section: sectionOfType(r.type)! }));
}

/** This section's rows, to keep names (any capitals) and keys apart. */
function inSection(tx: Tx, tenantId: string, section: CompanySection) {
  return tx
    .select({ id: masterValues.id, key: masterValues.key, label: masterValues.label })
    .from(masterValues)
    .where(and(eq(masterValues.tenantId, tenantId), eq(masterValues.masterType, typeOf(section))));
}

const alreadyThere = (name: string, section: CompanySection) =>
  fail(`${name} is already in the ${sectionLabel(section)} list`, 409);

const audit = (tx: Tx, session: SessionUser, action: string, id: string, meta: Record<string, unknown>) =>
  recordAudit(tx, {
    tenantId: session.tenantId,
    actorUserId: session.userId,
    action,
    entityType: "product_company",
    entityId: id,
    meta,
  });

export async function addCompany(tx: Tx, session: SessionUser, name: string, section: CompanySection): Promise<Company> {
  const have = await inSection(tx, session.tenantId, section);
  if (have.some((r) => r.label.toLowerCase() === name.toLowerCase())) throw alreadyThere(name, section);
  // A renamed row keeps its old key, so the key made from a name may be taken.
  const keys = new Set(have.map((r) => r.key));
  const base = slugKey(name) || "company";
  let key = base;
  for (let n = 2; keys.has(key); n++) key = `${base.slice(0, 74)}_${n}`;
  const [row] = await tx
    .insert(masterValues)
    .values({ tenantId: session.tenantId, masterType: typeOf(section), key, label: name, isActive: true, isSystemDefault: false })
    .onConflictDoNothing()
    .returning({ id: masterValues.id });
  if (!row) throw alreadyThere(name, section);
  await audit(tx, session, "product_company.create", row.id, { name, section });
  return { id: row.id, name, section };
}

async function find(tx: Tx, tenantId: string, id: string) {
  const [row] = await tx
    .select({ name: masterValues.label, type: masterValues.masterType })
    .from(masterValues)
    .where(and(eq(masterValues.id, id), eq(masterValues.tenantId, tenantId), inArray(masterValues.masterType, TYPES)))
    .limit(1);
  if (!row) throw fail("Company not found", 404);
  return { name: row.name, section: sectionOfType(row.type)! };
}

export async function renameCompany(tx: Tx, session: SessionUser, id: string, name: string) {
  const before = await find(tx, session.tenantId, id);
  const have = await inSection(tx, session.tenantId, before.section);
  if (have.some((r) => r.id !== id && r.label.toLowerCase() === name.toLowerCase())) throw alreadyThere(name, before.section);
  await tx
    .update(masterValues)
    .set({ label: name, updatedAt: new Date() })
    .where(and(eq(masterValues.id, id), eq(masterValues.tenantId, session.tenantId)));
  // Agencies of this section (or of no stated type) that held the old name. One
  // that would then repeat another agency keeps the old name.
  const moved = await tx.execute(sql`
    UPDATE insurance_agencies a SET insurer = ${name}, updated_at = now()
     WHERE a.tenant_id = ${session.tenantId}::uuid
       AND lower(a.insurer) = lower(${before.name})
       AND (a.segment IS NULL OR a.segment = ${before.section}
            OR (a.segment = 'both' AND ${before.section} IN ('life', 'general')))
       AND NOT EXISTS (
         SELECT 1 FROM ${insuranceAgencies} o
          WHERE o.tenant_id = a.tenant_id AND o.id <> a.id
            AND lower(COALESCE(o.insurer, '')) = lower(${name})
            AND lower(o.agency_name) = lower(a.agency_name)
            AND lower(COALESCE(o.agency_code, '')) = lower(COALESCE(a.agency_code, '')))
  `);
  const agencies = moved.rowCount ?? 0;
  await audit(tx, session, "product_company.update", id, { from: before.name, name, section: before.section, agencies });
  return { company: { id, name, section: before.section } satisfies Company, agencies };
}

export async function deleteCompany(tx: Tx, session: SessionUser, id: string) {
  const before = await find(tx, session.tenantId, id);
  await tx.delete(masterValues).where(and(eq(masterValues.id, id), eq(masterValues.tenantId, session.tenantId)));
  await audit(tx, session, "product_company.delete", id, before);
}
