/**
 * Module export — the shape every module's export definition takes.
 *
 * One engine (run.ts) serves the Export button on every list. A module
 * declares WHAT may be exported (a fixed column list — the user can only pick
 * from it, never name a column), FROM where, and WHO may see which rows (its
 * `where`, which must apply the same access scope as the module's own list).
 */

import type { SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import type { Capability } from "@/lib/auth/rbac";

/** How a value is written to the sheet. */
export type ExportKind = "text" | "number" | "money" | "date" | "datetime" | "bool";

/**
 * A personal-data class. A column carrying one is left out when the firm's
 * licence hides that field (lib/auth/field-gate.ts), and its export is
 * recorded in the audit trail as personal data read.
 */
export type PiiClass = "pan" | "phone" | "email" | "dob" | "address" | "bank";

export type ExportColumn = {
  /** Stable id the dialog sends back. */
  key: string;
  /** Column heading in the file and label in the dialog. */
  label: string;
  /** Dialog grouping ("Contact", "Investment", …). */
  group?: string;
  /** The value — a developer-written SQL expression over the module's FROM. */
  sql: SQL;
  kind?: ExportKind;
  /** Ticked when the user has no saved choice for this module. */
  default?: boolean;
  pii?: PiiClass;
  /**
   * Blank this value on rows where the module's mask of this name is false:
   * a row the viewer may see whose CLIENT they may not (a ticket assigned to
   * them about a colleague's client), as the list page blanks it.
   */
  mask?: string;
  /** A column only some firms have: the per-firm feature flag that must be on. */
  flag?: string;
  /** A column that needs its own permission (a client's AUM, a policy's commission). */
  cap?: Capability;
};

/** What a module adds to offer a PDF report besides Excel and CSV (lib/export/pdf.ts). */
export type ExportPdf = {
  /** The report's heading, e.g. "BUSINESS ENTRIES REPORT". */
  title: string;
  /** Counted once each in the heading: a row per line, an entry per id. */
  record: { id: SQL; one: string; many: string };
  /** A total of the amount column by this, when that column is picked. */
  breakdown?: { label: string; by: SQL; amountKey: string };
  /** Columns that read differently in the report than their spreadsheet value. */
  sql?: Record<string, SQL>;
  /** The period and filters the file was made under. */
  describe: (params: URLSearchParams) => { period: string; filters: string[] };
};

export type ExportModule = {
  key: string;
  /** "Leads" — dialog title and audit wording. */
  label: string;
  /** File name stem: leads → leads-2026-10-02.xlsx */
  fileName: string;
  /** Licence subject for PII field gating ("investor", "lead", …). */
  piiSubject?: string;
  /**
   * May this person export this module at all? Checked in addition to the
   * export permission — normally the module's own view permission.
   */
  canView: (session: SessionUser) => boolean;
  /**
   * A module only some firms have (a per-firm feature flag). When it answers
   * false the module does not exist for that firm: not listed, and its export
   * is "Unknown module".
   */
  enabled?: (session: SessionUser) => Promise<boolean>;
  /**
   * false: its personal-data columns are people the licence's field permissions
   * do not describe (not clients or leads), so they are not hidden by them. The
   * export is still audited as personal data read.
   */
  piiGated?: false;
  /** Clients use `investor.bulk_export` instead of `data.export`. */
  exportCapability?: "data.export" | "investor.bulk_export";
  /** FROM (and JOINs) — aliases the columns and `where` refer to. */
  from: SQL;
  /** The record's own id over `from`: the first column, "Record ID", of every Excel and CSV file. */
  recordId: SQL;
  /**
   * Every condition: the tenant, the viewer's access scope, and the list
   * page's own filters read from its URL (`params`). Return the list; the
   * engine ANDs them.
   */
  where: (tx: Tx, session: SessionUser, params: URLSearchParams) => Promise<SQL[]>;
  /** Conditions the columns' `mask` names refer to, from the page's own helpers. */
  masks?: (tx: Tx, session: SessionUser) => Promise<Record<string, SQL>>;
  orderBy?: SQL;
  columns: ExportColumn[];
  pdf?: ExportPdf;
};
