/**
 * The dashboard's client filters as a LIST page reads them from its URL — the
 * other half of components/dashboards/system/links.ts. A list that builds its
 * scope here and applies clientWhere / clientRecordWhere / srWhere counts
 * exactly what the card counted, so a figure opens onto its own rows. Like
 * every filter they only NARROW: the viewer's access scope still applies.
 */

import { clientFilterFromParams, clientFilterWhere } from "@/lib/dashboard/my/window";
import type { MetricScope } from "./scope";

type Params = Record<string, string | undefined>;

const csv = (v: string | undefined) => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);

/**
 * `keys` renames a param on a page that already uses the usual name for
 * something else (the insurance register's `segment` is Life / General).
 */
export function listClientScope(
  tenantId: string, sp: Params, keys: Partial<Record<"rm" | "branch" | "segment" | "category", string>> = {},
): MetricScope {
  // The RM desk's client filters (city, type, new / existing …), as its links carry them.
  const desk = clientFilterFromParams(sp);
  return {
    tenantId,
    clientSql: desk ? (alias) => clientFilterWhere(desk, alias) : undefined,
    rmIds: csv(sp[keys.rm ?? "rm"]),
    branchIds: csv(sp[keys.branch ?? "branch"]),
    segments: csv(sp[keys.segment ?? "segment"]),
    categories: csv(sp[keys.category ?? "category"]),
    familyIds: csv(sp.fam),
    tags: csv(sp.tag),
    leadSources: csv(sp.src),
    amcs: csv(sp.amc),
  };
}
