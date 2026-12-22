/**
 * One client's held schemes, running SIPs and open SIP rejections, for the New
 * task form's request table (lib/tasks/held-schemes). SERVER-ONLY. The caller
 * has already checked that the viewer may open the client.
 */

import { and, desc, eq, inArray } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { folios, sipRejections, sips, SIP_OPEN_STATUSES } from "@/db/schema";
import { valueInvestor } from "@/lib/finance/valuation";
import { withSchemeCategories } from "@/lib/investors/scheme-categories";
import { holdingOptions, rejectedSipOptions, uniqueHeld, type HeldScheme, type HeldSchemes } from "@/lib/tasks/held-schemes";

export async function loadHeldSchemes(tx: Tx, tenantId: string, investorId: string): Promise<HeldSchemes> {
  // The same positions the client page shows.
  const valuation = await valueInvestor(tx, investorId);

  const sipRows = await tx
    .select({
      id: sips.id,
      status: sips.status,
      schemeName: sips.schemeName,
      folioNumber: sips.folioNumber,
      folioOnFile: folios.folioNumber,
      amcName: sips.amcName,
      amount: sips.amount,
      frequency: sips.frequency,
    })
    .from(sips)
    .leftJoin(folios, eq(folios.id, sips.folioId))
    .where(and(eq(sips.tenantId, tenantId), eq(sips.investorId, investorId), inArray(sips.status, ["active", "paused", "pending", "rejected"])));
  const folioOfSip = (s: (typeof sipRows)[number]) => (s.folioNumber || s.folioOnFile || "").trim();

  const bounced = await tx
    .select({
      sipId: sipRejections.sipId,
      schemeName: sipRejections.schemeName,
      folioNumber: sipRejections.folioNumber,
      amcName: sipRejections.amcName,
      amount: sipRejections.rejectionAmount,
      date: sipRejections.rejectionDate,
    })
    .from(sipRejections)
    .where(
      and(
        eq(sipRejections.tenantId, tenantId),
        eq(sipRejections.investorId, investorId),
        inArray(sipRejections.recoveryStatus, [...SIP_OPEN_STATUSES]),
      ),
    )
    .orderBy(desc(sipRejections.rejectionDate));

  const fromSip = (s: (typeof sipRows)[number]): HeldScheme => ({
    schemeName: (s.schemeName ?? "").trim(),
    folio: folioOfSip(s),
    amcName: s.amcName ?? "",
    category: "",
    amount: s.amount != null ? Number(s.amount) : null,
    frequency: s.frequency,
    date: null,
  });
  const sipById = new Map(sipRows.map((s) => [s.id, s]));

  const running = sipRows.filter((s) => s.status !== "rejected").map(fromSip);
  const lists: HeldSchemes = {
    holding: uniqueHeld(holdingOptions(valuation.holdings), "holding"),
    sip: uniqueHeld(running, "sip"),
    // Open rows of SIP Rejections first (newest first), then SIPs the registrar rejected outright, then running SIPs.
    rejected_sip: rejectedSipOptions(
      [
        ...bounced.map((r): HeldScheme => {
          const sip = r.sipId ? sipById.get(r.sipId) : undefined;
          return {
            schemeName: (r.schemeName || sip?.schemeName || "").trim(),
            folio: (r.folioNumber || (sip ? folioOfSip(sip) : "")).trim(),
            amcName: r.amcName || sip?.amcName || "",
            category: "",
            amount: r.amount != null ? Number(r.amount) : null,
            frequency: null,
            date: r.date,
          };
        }),
        ...sipRows.filter((s) => s.status === "rejected").map(fromSip),
      ],
      running,
    ),
  };

  // The asset class travels to the Business entry a request books.
  const all = [...lists.holding, ...lists.sip, ...lists.rejected_sip];
  const legs = all.map((r) => ({ schemeName: r.schemeName, category: null as string | null }));
  const [withClass] = await withSchemeCategories(tx, [{ schemes: legs }]);
  all.forEach((r, i) => {
    r.category = withClass.schemes[i]?.category ?? "";
  });
  return lists;
}
