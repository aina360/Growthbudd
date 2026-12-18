/**
 * The RM / Branch quick filter on a worklist report — StandardReportFilterBar
 * with no period (these lists are "as of today"). Renders nothing for a viewer
 * who sees only their own book, since there is nothing to narrow.
 */

import { StandardReportFilterBar } from "@/components/reports/StandardReportFilterBar";
import type { FilterOption } from "@/lib/reports/access";

export function WorklistFilterBar({
  reportKey,
  reportTitle,
  options,
  rmId,
  branchId,
  savable = true,
}: {
  reportKey: string;
  reportTitle: string;
  options: { offerPeople: boolean; people: FilterOption[]; branches: FilterOption[] };
  rmId: string | null;
  branchId: string | null;
  /** False when the URL carries the page's own params, which a saved view would drop. */
  savable?: boolean;
}) {
  if (!options.offerPeople) return null;
  return (
    <StandardReportFilterBar
      reportKey={reportKey}
      reportTitle={reportTitle}
      period={null}
      rm={rmId}
      branch={branchId}
      people={options.people}
      branches={options.branches}
      savable={savable}
    />
  );
}
