/**
 * The registrar reports a firm uploads, by the CODE the registrar gives them
 * ("CAMS WBR2", "KFintech MFSD201") — the name operations staff know a file by.
 * Each entry says which import (source + kind) reads it. Drives the Upload tab's
 * picker and the Help tab, so the two can never disagree.
 *
 * Codes marked `approx` come from registrar and vendor documentation and have
 * not yet been confirmed against a real download (see file-types.ts
 * fileNamesApprox); the importer also recognises files by their columns, so a
 * file picked under a near-miss code still imports.
 */
import type { RtaSource } from "@/db/schema/rta_imports";
import type { RtaFileKind } from "@/db/schema/rta_imports";

export type ReportGroup = "transaction" | "folio" | "sip" | "other";

export const REPORT_GROUPS: Array<{ key: ReportGroup; label: string }> = [
  { key: "transaction", label: "Transaction file" },
  { key: "folio", label: "Folio master file" },
  { key: "sip", label: "SIP / STP file" },
  { key: "other", label: "Other reports" },
];

export type ReportCode = {
  id: string;
  group: ReportGroup;
  source: Extract<RtaSource, "cams" | "kfintech">;
  kind: RtaFileKind;
  /** "WBR2", "MFSD201 / MFSD307" — empty when the registrar names it in words only. */
  code: string;
  name: string;
  formats: string;
  /** What to ask the registrar for, in one line, for the Help tab. */
  ask: string;
  frequency: string;
  approx?: boolean;
};

export const REPORT_CODES: ReportCode[] = [
  // Transactions
  { id: "cams-wbr2", group: "transaction", source: "cams", kind: "daily_transaction_feed", code: "WBR2", name: "Transaction file", formats: "DBF, CSV, Excel or ZIP", ask: "WBR2 — Investor transactions for a period", frequency: "Daily" },
  { id: "cams-wbr2a", group: "transaction", source: "cams", kind: "daily_transaction_feed", code: "WBR2A / WBR2C", name: "Transaction file (lot level)", formats: "DBF, CSV, Excel or ZIP", ask: "WBR2A or WBR2C — Investor transactions, lot level", frequency: "Daily" },
  { id: "cams-wbr10", group: "transaction", source: "cams", kind: "daily_transaction_feed", code: "WBR10", name: "Transaction feed (CRMS format)", formats: "DBF, CSV, Excel or ZIP", ask: "WBR10 — Transaction feed, CRMS format", frequency: "Daily" },
  { id: "kfin-201", group: "transaction", source: "kfintech", kind: "daily_transaction_feed", code: "MFSD201 / MFSD307", name: "Transaction file", formats: "CSV, DBF, Excel or ZIP", ask: "MFSD201 (on request) or MFSD307 (subscription) — Transaction report", frequency: "Daily" },

  // Folio master and holdings
  { id: "cams-wbr9", group: "folio", source: "cams", kind: "folio_master_dump", code: "WBR9", name: "Investor static / folio master", formats: "Excel, DBF or ZIP", ask: "WBR9 — Investor static details (CRMS format)", frequency: "Monthly, and after big changes" },
  { id: "cams-wbr22", group: "folio", source: "cams", kind: "monthly_aum_statement", code: "WBR22", name: "AUM by scheme by investor", formats: "Excel, DBF or ZIP", ask: "WBR22 — AuM on a date by scheme by investor", frequency: "Monthly" },
  { id: "kfin-211", group: "folio", source: "kfintech", kind: "folio_master_dump", code: "MFSD211 / MFSD311", name: "Investor master", formats: "CSV or ZIP", ask: "MFSD211 (on request) or MFSD311 (subscription) — Investor master information", frequency: "Monthly, and after big changes" },
  { id: "kfin-203", group: "folio", source: "kfintech", kind: "folio_master_dump", code: "MFSD203 / MFSD310", name: "Client-wise AUM (holdings)", formats: "CSV or ZIP", ask: "MFSD203 (on request) or MFSD310 (subscription) — Client-wise AUM", frequency: "Monthly" },

  // SIP / STP
  { id: "cams-wbr49", group: "sip", source: "cams", kind: "monthly_sip_book", code: "WBR49", name: "SIP / STP register", formats: "DBF, Excel or ZIP", ask: "WBR49 — SIP/STP procured for the period", frequency: "Monthly" },
  { id: "kfin-sip", group: "sip", source: "kfintech", kind: "monthly_sip_book", code: "MFSD230 / MFSD243 / MFSD313", name: "SIP register", formats: "CSV or ZIP", ask: "MFSD230 / MFSD243 (on request) or MFSD313 (subscription) — SIP registrations", frequency: "Monthly" },
  { id: "cams-sip-rej", group: "sip", source: "cams", kind: "sip_rejection_report", code: "", name: "SIP rejection / bounce report", formats: "CSV, Excel or ZIP", ask: "SIP rejection (NACH bounce) report", frequency: "Daily", approx: true },
  { id: "kfin-sip-rej", group: "sip", source: "kfintech", kind: "sip_rejection_report", code: "", name: "SIP rejection / bounce report", formats: "CSV, Excel or ZIP", ask: "SIP rejection (NACH bounce) report", frequency: "Daily", approx: true },

  // Other
  { id: "cams-red", group: "other", source: "cams", kind: "redemption_report", code: "", name: "Redemption report", formats: "CSV, Excel or ZIP", ask: "Redemption report for a period", frequency: "Daily", approx: true },
  { id: "kfin-red", group: "other", source: "kfintech", kind: "redemption_report", code: "MFSD245 / MFSD345", name: "Redemption report", formats: "CSV or ZIP", ask: "MFSD245 (on request) or MFSD345 (subscription) — Redemptions", frequency: "Daily", approx: true },
  { id: "cams-nach", group: "other", source: "cams", kind: "nach_mandate_status", code: "", name: "NACH mandate status", formats: "CSV, Excel or ZIP", ask: "NACH / UMRN mandate status report", frequency: "Monthly", approx: true },
  { id: "kfin-nach", group: "other", source: "kfintech", kind: "nach_mandate_status", code: "", name: "NACH mandate status", formats: "CSV, Excel or ZIP", ask: "NACH / UMRN mandate status report", frequency: "Monthly", approx: true },
  { id: "cams-brk", group: "other", source: "cams", kind: "monthly_brokerage", code: "", name: "Brokerage statement", formats: "CSV, Excel or ZIP", ask: "Monthly brokerage (trail) statement", frequency: "Monthly", approx: true },
  { id: "kfin-brk", group: "other", source: "kfintech", kind: "monthly_brokerage", code: "MFSD205–208 / MFSD238", name: "Brokerage statement", formats: "CSV or ZIP", ask: "MFSD205–208 or MFSD238 — Brokerage", frequency: "Monthly", approx: true },
];

const REGISTRAR = { cams: "CAMS", kfintech: "KFintech" } as const;

/** "CAMS Transaction file (WBR2 · DBF, CSV, Excel or ZIP)" — the picker's line. */
export function reportCodeLabel(r: ReportCode): string {
  return `${REGISTRAR[r.source]} ${r.name}${r.code ? ` (${r.code})` : ""}`;
}

export function registrarLabel(source: string): string {
  return source === "cams" ? "CAMS" : source === "kfintech" ? "KFintech" : source;
}
