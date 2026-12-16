/**
 * What the Agency Master list shows under its search and filters — the ONE
 * definition, shared by the page and the export. Columns are qualified with the
 * table name.
 */
import { sql, type SQL } from "drizzle-orm";
import { advancedFilterConds } from "@/lib/filter/embed";

const list = (v: string | null) => (v ?? "").split(",").filter(Boolean);

export function agencyConditions(tenantId: string, params: URLSearchParams): SQL[] {
  const conds: SQL[] = [sql`insurance_agencies.tenant_id = ${tenantId}::uuid`];
  const q = (params.get("q") ?? "").trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    conds.push(sql`(insurance_agencies.agency_name ILIKE ${like} OR insurance_agencies.agency_code ILIKE ${like}
      OR insurance_agencies.insurer ILIKE ${like} OR insurance_agencies.contact_no ILIKE ${like}
      OR insurance_agencies.email ILIKE ${like})`);
  }
  const insurers = list(params.get("insurer"));
  if (insurers.length) {
    conds.push(sql`insurance_agencies.insurer IN (${sql.join(insurers.map((v) => sql`${v}`), sql`, `)})`);
  }
  const segments = list(params.get("segment"));
  if (segments.length) {
    conds.push(sql`insurance_agencies.segment IN (${sql.join(segments.map((v) => sql`${v}`), sql`, `)})`);
  }
  const status = params.get("status");
  if (status === "active") conds.push(sql`insurance_agencies.is_active`);
  if (status === "inactive") conds.push(sql`NOT insurance_agencies.is_active`);
  conds.push(...advancedFilterConds(params, "agency", "insurance_agencies.id"));
  return conds;
}
