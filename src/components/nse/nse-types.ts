/** Shapes the NSE screens share — what GET /api/investors/[id]/nse returns. */
import type { NseLifecycle } from "@/lib/nse/journey";
import type { ClientFacts } from "@/lib/nse/readiness-core";
import type { SipRule } from "@/lib/nse/sip-rules";
import type { ProgressOrder } from "./NseOrderExtras";

export type Mandate = {
  id: string;
  mandateId: string | null;
  mandateType: "X" | "E";
  amount: string;
  accountMasked: string | null;
  bankName: string | null;
  ifsc: string | null;
  startDate: string | null;
  endDate: string | null;
  status: "submitting" | "unknown" | "failed" | "pending" | "approved" | "rejected" | "cancelled";
  exchangeStatus: string | null;
  umrn: string | null;
  remark: string | null;
  createdAt: string;
};

export type OrderKind = "purchase" | "redemption" | "xsip" | "switch" | "stp" | "swp";
export type Order = {
  id: string;
  kind: OrderKind;
  schemeCode: string | null;
  schemeName: string | null;
  toSchemeName: string | null;
  buySellType: string | null;
  units: string | null;
  allUnits: boolean;
  folioNo: string | null;
  mandateId: string | null;
  exchangeRef: string | null;
  exchangeStatus: string | null;
  exchangeRemark: string | null;
  error: string | null;
  authLink: string | null;
  paymentMode: string | null;
  paymentStatus: string | null;
  paymentRemark: string | null;
  paymentLink: string | null;
  linkSentAt: string | null;
  businessEntryId: string | null;
  placedAt: string | null;
  createdAt: string;
  placedByName: string | null;
  placedVia?: string | null;
  lifecycle: NseLifecycle | null;
} & ProgressOrder;

export type Holding = { key: string; folioNo: string; schemeName: string; isin: string | null; units: number | null; value: number | null; nseSchemeCode: string | null; amcCode: string | null };
export type Bank = { index: number; accountType: string; accountMasked: string; ifsc: string; bankName: string; isDefault: boolean };
export type Scheme = {
  schemeCode: string;
  schemeName: string;
  amcCode: string | null;
  isin: string | null;
  minPurchase: string | null;
  additionalMinPurchase: string | null;
  maxPurchase: string | null;
  sipRules?: SipRule[] | null;
};

export type PanelData = {
  connected: boolean;
  enabled: boolean;
  env: "live" | "uat" | null;
  ucc: string | null;
  pan: string | null;
  canAct: boolean;
  /** Units held in folios, not demat — which of NSE's SIP rules apply. */
  physical: boolean;
  readiness: { facts: ClientFacts; checkedAt: string } | null;
  holdings: Holding[];
  mandates: Mandate[];
  orders: Order[];
  documents: Array<{ id: string; kind: "mandate" | "fatca" | "aof" | "cheque"; reference: string | null; fileName: string; status: "uploaded" | "failed"; remark: string | null; createdAt: string }>;
};

export const mandateLabel = (m: Pick<Mandate, "mandateId" | "bankName" | "accountMasked">) => [m.bankName, m.accountMasked].filter(Boolean).join(" ") || `Mandate ${m.mandateId ?? ""}`;
