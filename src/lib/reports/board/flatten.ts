/**
 * Flatten what a MIS board shows into plain rows + columns for Export (Excel /
 * CSV) — pure and client-safe; the loaders' types are imported as types only.
 *
 * Each function returns the table AS ON SCREEN: subtotal and total rows stay
 * in place and say what they are, so the sheet reads like the page.
 */

import type { BackOfficeWorkReport } from "@/lib/service/back-office-work";
import type { RmMatrix } from "@/lib/business/rm-matrix";
import type { NetSalesMatrix } from "@/lib/business/net-sales-matrix";
import type { OtherServicesReport } from "@/lib/service/other-services-report";
import type { RedemptionRow } from "@/lib/business/redemption-report";
import type { SipRejReport } from "@/lib/business/sip-rejection-report";
import type { ClaimRow } from "@/lib/insurance/claims-summary";
import type { AdvisorProduction } from "@/lib/insurance/advisor-production";
import type { SipHealth } from "@/lib/finance/sip-health";
import type { SifRow } from "@/lib/business/sif-status";
import type { EffortsStatus } from "@/lib/finance/efforts";

export type Col = { key: string; label: string };
export type Flat = { rows: Record<string, unknown>[]; columns: Col[] };

/** value ÷ target as a percentage, one decimal; null without a target. */
export function pctOf(value: number, target: number): number | null {
  if (!(target > 0)) return null;
  return Math.round((value / target) * 1000) / 10;
}

export function flattenBackOffice(r: BackOfficeWorkReport): Flat {
  const rows: Record<string, unknown>[] = r.rows.map((x) => ({
    particular: x.label,
    onlineValue: x.online.value,
    onlineNo: x.online.count,
    offlineValue: x.offline.value,
    offlineNo: x.offline.count,
    totalValue: x.total.value,
    totalNo: x.total.count,
  }));
  const sum = (k: string) => rows.reduce((a, x) => a + Number(x[k] ?? 0), 0);
  rows.push({
    particular: "Total",
    onlineValue: sum("onlineValue"),
    onlineNo: sum("onlineNo"),
    offlineValue: sum("offlineValue"),
    offlineNo: sum("offlineNo"),
    totalValue: sum("totalValue"),
    totalNo: sum("totalNo"),
  });
  return {
    rows,
    columns: [
      { key: "particular", label: r.branchName },
      { key: "onlineValue", label: "Online value (₹)" },
      { key: "onlineNo", label: "Online no." },
      { key: "offlineValue", label: "Offline value (₹)" },
      { key: "offlineNo", label: "Offline no." },
      { key: "totalValue", label: "Total value (₹)" },
      { key: "totalNo", label: "Total no." },
    ],
  };
}

export function flattenRmMatrix(m: RmMatrix): Flat {
  const cols: Col[] = [
    { key: "sr", label: "Sr." },
    { key: "name", label: "Name" },
    ...m.columns.map((c, i) => ({ key: `c${i}`, label: c.label })),
    ...(m.hasNet ? [{ key: "net", label: "Net" }] : []),
  ];
  const line = (sr: number | "", name: string, values: number[]) => {
    const o: Record<string, unknown> = { sr, name };
    m.columns.forEach((_, i) => (o[`c${i}`] = values[i] ?? 0));
    if (m.hasNet) o.net = (values[0] ?? 0) - (values[1] ?? 0);
    return o;
  };
  const rows = m.rows.map((r, i) => line(i + 1, r.name, r.values));
  rows.push(line(m.rows.length + 1, m.outside.name, m.outside.values));
  rows.push(line("", m.total.name, m.total.values));
  return { rows, columns: cols };
}

export function flattenNetSales(m: NetSalesMatrix): Flat {
  let platform = "";
  const rows: Record<string, unknown>[] = m.rows.map((r) => {
    if (r.kind === "platform_total") platform = r.label;
    return {
      platform: r.kind === "platform_total" ? r.label : platform,
      assetClass: r.kind === "platform_total" ? "All" : r.label,
      gross: r.gross,
      redemption: r.redemption,
      net: r.net,
    };
  });
  rows.push({ platform: "Grand Total", assetClass: "", gross: m.total.gross, redemption: m.total.redemption, net: m.total.net });
  return {
    rows,
    columns: [
      { key: "platform", label: "Platform" },
      { key: "assetClass", label: "Asset class" },
      { key: "gross", label: "Gross sales (₹)" },
      { key: "redemption", label: "Redemption (₹)" },
      { key: "net", label: "Net sales (₹)" },
    ],
  };
}

export function flattenOtherServices(d: OtherServicesReport): Flat {
  const rows: Record<string, unknown>[] = d.rows.map((r, i) => {
    const o: Record<string, unknown> = { sr: i + 1, particular: r.label };
    d.branches.forEach((b, ci) => (o[b.id] = r.counts[ci] ?? 0));
    o.total = r.counts.reduce((a, c) => a + c, 0);
    return o;
  });
  const total: Record<string, unknown> = { sr: "", particular: "Total" };
  d.branches.forEach((b, ci) => (total[b.id] = d.rows.reduce((a, r) => a + (r.counts[ci] ?? 0), 0)));
  total.total = d.rows.reduce((a, r) => a + r.counts.reduce((x, c) => x + c, 0), 0);
  rows.push(total);
  return {
    rows,
    columns: [
      { key: "sr", label: "Sr." },
      { key: "particular", label: "Particulars" },
      ...d.branches.map((b) => ({ key: b.id, label: b.name })),
      ...(d.branches.length > 1 ? [{ key: "total", label: "All branches" }] : []),
    ],
  };
}

export function flattenRedemption(list: RedemptionRow[]): Flat {
  let owner = "";
  const rows = list.map((r) => {
    if (r.kind === "client") {
      if (r.owner) owner = r.owner;
      return { owner, client: r.client ?? "", line: "Client", amount: r.amount };
    }
    const line = r.kind === "rm_total" ? "RM total" : r.kind === "desk_total" ? "Desk total" : r.kind === "branch_total" ? "Branch total" : "Firm total";
    return { owner: r.kind === "rm_total" ? owner : "", client: r.kind === "rm_total" ? "TOTAL" : r.label ?? "", line, amount: r.amount };
  });
  return {
    rows,
    columns: [
      { key: "owner", label: "Contact owner" },
      { key: "client", label: "Client name" },
      { key: "line", label: "Row" },
      { key: "amount", label: "Amount (₹)" },
    ],
  };
}

export function flattenSipRejection(r: SipRejReport): Flat {
  const rows = r.rows.map((x) => {
    const o: Record<string, unknown> = { name: x.label, row: x.kind === "rm" ? "RM" : x.kind === "desk_total" ? "Desk total" : "Branch total" };
    x.values.forEach((v, i) => (o[`c${i}`] = v));
    return o;
  });
  return {
    rows,
    columns: [{ key: "name", label: r.branchName }, { key: "row", label: "Row" }, ...r.columns.map((c, i) => ({ key: `c${i}`, label: c }))],
  };
}

export function flattenClaims(list: ClaimRow[]): Flat {
  return {
    rows: list.map((r, i) => ({ sr: i + 1, label: r.label, count: r.count, amount: r.amount, settled: r.settled })),
    columns: [
      { key: "sr", label: "Sr." },
      { key: "label", label: "Claim data" },
      { key: "count", label: "In numbers" },
      { key: "amount", label: "Amount (₹)" },
      { key: "settled", label: "Claim settled (₹)" },
    ],
  };
}

export function flattenProduction(p: AdvisorProduction): Flat {
  const rows: Record<string, unknown>[] = [];
  const block = (line: string, list: AdvisorProduction["personal"]) => {
    for (const r of list) rows.push({ line, category: r.label, newPrem: r.newPrem, renewalPrem: r.renewalPrem, total: r.newPrem + r.renewalPrem });
    const n = list.reduce((a, r) => a + r.newPrem, 0);
    const rn = list.reduce((a, r) => a + r.renewalPrem, 0);
    rows.push({ line, category: "TOTAL", newPrem: n, renewalPrem: rn, total: n + rn });
  };
  block("Personal Lines", p.personal);
  block("Commercial / General Lines", p.commercial);
  return {
    rows: rows.map((r) => ({ advisor: p.advisorName, fy: p.fiscalYear, ...r })),
    columns: [
      { key: "advisor", label: "Advisor" },
      { key: "fy", label: "FY" },
      { key: "line", label: "Line" },
      { key: "category", label: "Category" },
      { key: "newPrem", label: "New (₹)" },
      { key: "renewalPrem", label: "Renewal (₹)" },
      { key: "total", label: "New + Renewal (₹)" },
    ],
  };
}

export function flattenSipHealth(d: SipHealth): Flat {
  const rows = [
    { group: "SIP Health", metric: "Live SIP (book)", amount: d.liveSip.amount, count: d.liveSip.count },
    { group: "SIP Health", metric: "Fresh SIP", amount: d.fresh.amount, count: d.fresh.count },
    { group: "SIP Health", metric: "Fresh SIP — new clients", amount: d.freshNew, count: null },
    { group: "SIP Health", metric: "Fresh SIP — existing clients", amount: d.freshExisting, count: null },
    { group: "SIP Health", metric: "Stopped SIP", amount: d.stopped.amount, count: d.stopped.count },
    { group: "SIP Health", metric: "Net SIP (Fresh − Stopped)", amount: d.netSip, count: null },
    { group: "SIP Health", metric: "Maturing", amount: d.maturing.amount, count: d.maturing.count },
    { group: "SIP Health", metric: "Bounced / Rejected", amount: d.bounced.amount, count: d.bounced.count },
    { group: "Efforts", metric: "New leads", amount: null, count: d.efforts.newLeads },
    { group: "Efforts", metric: "Review meetings done", amount: null, count: d.efforts.reviewsDone },
    { group: "Efforts", metric: "Tasks completed", amount: null, count: d.efforts.tasksCompleted },
  ];
  return {
    rows,
    columns: [
      { key: "group", label: "Section" },
      { key: "metric", label: "Metric" },
      { key: "amount", label: "Amount (₹)" },
      { key: "count", label: "Count" },
    ],
  };
}

/** The Growth MIS's three panels in one sheet; a panel that did not load is left out. */
export function flattenGrowthMis(efforts: EffortsStatus | null, sip: SipHealth | null, net: NetSalesMatrix | null): Flat {
  const rows: Record<string, unknown>[] = [];
  for (const r of efforts?.rows ?? []) {
    rows.push({ section: "Efforts", item: r.label, plan: r.planned, actual: r.actual, pct: pctOf(r.actual, r.planned) });
  }
  if (sip) {
    const s = (item: string, amount: number) => rows.push({ section: "SIP Health", item, amount });
    s("Live SIP", sip.liveSip.amount);
    s("Net SIP", sip.netSip);
    s("Fresh SIP — new clients", sip.freshNew);
    s("Fresh SIP — existing clients", sip.freshExisting);
    s("Stopped", sip.stopped.amount);
    s("Maturing", sip.maturing.amount);
    s("Bounced", sip.bounced.amount);
  }
  if (net) {
    for (const r of net.rows.filter((x) => x.kind === "platform_total")) {
      rows.push({ section: "Net Sales", item: r.label, gross: r.gross, redemption: r.redemption, net: r.net });
    }
    if (net.rows.length) rows.push({ section: "Net Sales", item: "Total", gross: net.total.gross, redemption: net.total.redemption, net: net.total.net });
  }
  return {
    rows,
    columns: [
      { key: "section", label: "Section" },
      { key: "item", label: "Item" },
      { key: "plan", label: "Plan" },
      { key: "actual", label: "Actual" },
      { key: "pct", label: "% achieved" },
      { key: "amount", label: "Amount (₹)" },
      { key: "gross", label: "Gross (₹)" },
      { key: "redemption", label: "Redemption (₹)" },
      { key: "net", label: "Net (₹)" },
    ],
  };
}

export function flattenSif(list: SifRow[]): Flat {
  return {
    rows: list.map((r) => ({ label: r.label, target: r.target, actual: r.actual, pct: pctOf(r.actual, r.target) })),
    columns: [
      { key: "label", label: "SIF business" },
      { key: "target", label: "Target (₹)" },
      { key: "actual", label: "Actual (₹)" },
      { key: "pct", label: "% achieved" },
    ],
  };
}
