/** The Business Entry draft an accepted NSE order becomes. Pure; tested in tests/nse-ucc.test.ts. */

import { EntryInput } from "@/lib/business/entry-input";
import type { nseOrders } from "@/db/schema/nse";

type Order = typeof nseOrders.$inferSelect;

const FREQ: Record<string, "weekly" | "monthly" | "quarterly" | "half_yearly" | "yearly"> = {
  WEEKLY: "weekly",
  FORTNIGHTLY: "monthly",
  MONTHLY: "monthly",
  QUARTERLY: "quarterly",
  "SEMI-ANNUAL": "half_yearly",
  ANNUAL: "yearly",
};

export function entryDraftFor(o: Order, client: { id: string; name: string; rmId: string | null }, today: string) {
  const txnType =
    o.kind === "purchase" ? (o.buySellType === "ADDITIONAL" || o.folioNo ? "additional_purchase" : "lumpsum")
    : o.kind === "xsip" ? "sip"
    : o.kind; // redemption · switch · stp · swp share the entry's words
  const recurring = o.kind === "xsip" || o.kind === "stp" || o.kind === "swp";
  const into = o.kind === "switch" || o.kind === "stp";
  const day = o.startDate ? Math.min(28, Number(o.startDate.slice(8, 10))) : null;
  const notes = [
    o.allUnits ? "All units" : null,
    o.units && !o.amount ? `${o.units} units` : null,
    o.frequency === "FORTNIGHTLY" ? "Fortnightly" : null,
  ].filter(Boolean).join(" · ");
  return EntryInput.parse({
    investorId: client.id,
    clientName: client.name,
    productType: "mutual_fund",
    platform: "NSE NMF",
    businessDate: today,
    status: "draft",
    rmId: client.rmId ?? o.placedBy,
    folioNo: o.folioNo ?? null,
    notes: `NSE ${o.exchangeRef ? `order ${o.exchangeRef}` : `ref ${o.memberUniqueId}`} — drafted when NSE accepted it.`,
    lines: [
      {
        schemeCode: into ? o.toSchemeCode : o.schemeCode,
        schemeName: (into ? o.toSchemeName : o.schemeName) || (into ? o.toSchemeCode : o.schemeCode) || "—",
        txnType,
        amount: Number(o.amount ?? 0),
        units: o.units != null ? Number(o.units) : null,
        frequency: recurring ? FREQ[o.frequency ?? ""] ?? "monthly" : "one_time",
        sipDate: o.kind === "xsip" && day ? String(day) : null,
        sipStartDate: o.kind === "xsip" ? o.startDate : null,
        fromSchemeCode: into ? o.schemeCode : null,
        fromSchemeName: into ? o.schemeName : null,
        folioNo: o.folioNo ?? null,
        notes: notes || null,
      },
    ],
  });
}
