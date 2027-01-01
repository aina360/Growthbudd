/**
 * Sheet view of Business Entries (We Care, 2027-01-01; flag `businessEntrySheetView`): the columns,
 * an entry as cells, and changed cells as the body of the PATCH the entry's own form sends. The page
 * builds the cells from here and the PATCH route compares against the same function.
 *
 * One row is one entry. What belongs to its schemes (type, scheme, amount, folio), its client and its
 * product is changed on the entry's own page, where they are checked together.
 *
 * Plain module (no DB, no React).
 */
import { BUSINESS_TYPE_LABEL, ENTRY_BUSINESS_TYPES, ENTRY_STATUS_LABEL, ENTRY_TRANSACTION_TYPES, TRANSACTION_TYPE_LABEL } from "@/lib/business/entry-options";
import type { SheetRequest } from "./cells";
import { personOptions, withHeld, type SheetPerson } from "./columns";
import type { SheetColumn, SheetOption, SheetRow } from "./core";

export const ENTRY_SHEET_FLAG = "businessEntrySheetView";

export type EntryLike = {
  businessDate?: string | null; status: string; rmId?: string | null; platform?: string | null; transactionType?: string | null;
  businessType?: string | null; associateName?: string | null; chequeNo?: string | null; chequeDate?: string | null; notes?: string | null;
};

const text = (v: unknown) => (v == null ? "" : String(v).trim());

/** The cells a person can change. */
export function entryCells(e: EntryLike): Record<string, string> {
  return {
    businessDate: text(e.businessDate).slice(0, 10),
    status: text(e.status),
    rmId: text(e.rmId),
    platform: text(e.platform),
    transactionType: text(e.transactionType),
    businessType: text(e.businessType),
    associateName: text(e.associateName),
    chequeNo: text(e.chequeNo),
    chequeDate: text(e.chequeDate).slice(0, 10),
    notes: text(e.notes).replace(/\r\n?/g, "\n"),
  };
}

/** A cheque goes with a Physical entry only, as on the form. */
export const isPhysicalPlatform = (platform: string | null | undefined) => /physical/i.test(platform ?? "");

const STATUS_DOT: Record<string, SheetOption["dot"]> = {
  none: "slate", draft: "slate", confirmed: "blue", emailed: "emerald", rejected: "rose", cancelled: "rose",
};

/** Said on a cell that is changed only on the entry's own page. */
const ON_PAGE = "Changed on the entry's page";

export function entrySheetColumns(a: {
  rows: readonly SheetRow[];
  people: readonly SheetPerson[];
  personName: (id: string) => string;
  /** The statuses this firm offers. */
  statuses: readonly string[];
  platforms: readonly string[];
  /** Null when the firm's form does not ask it. */
  associates: readonly string[] | null;
  transactionType: boolean;
  /** True when the firm's form asks Business Type. */
  businessType?: boolean;
  cheque: boolean;
}): SheetColumn[] {
  const held = (key: string) => a.rows.map((r) => r.cells[key] ?? "");
  const named = (names: readonly string[], key: string) => withHeld(names.map((n) => ({ value: n, label: n })), held(key), (v) => v);
  const platforms = named(a.platforms, "platform");
  const physical = platforms.map((p) => p.value).filter(isPhysicalPlatform);
  return [
    { key: "name", title: "Client", width: 200, kind: "text", lock: ON_PAGE },
    { key: "businessDate", title: "Date", width: 126, kind: "date", needed: "A business date is needed" },
    { key: "product", title: "Product", width: 130, kind: "text", lock: ON_PAGE },
    { key: "schemes", title: "Transactions", width: 300, kind: "text", lock: ON_PAGE },
    { key: "amount", title: "Amount", width: 130, kind: "money", lock: "The total of its schemes. Change them on the entry's page" },
    {
      key: "status", title: "Status", width: 132, kind: "choice", needed: "Choose a status",
      options: withHeld(
        a.statuses.map((s) => ({ value: s, label: ENTRY_STATUS_LABEL[s] ?? s, ...(STATUS_DOT[s] ? { dot: STATUS_DOT[s] } : {}) })),
        held("status"), (v) => ENTRY_STATUS_LABEL[v] ?? v, (v) => STATUS_DOT[v],
      ),
    },
    { key: "rmId", title: "RM", width: 180, kind: "choice", person: true, keep: "Choose a person", options: withHeld(personOptions(a.people), held("rmId"), a.personName) },
    { key: "platform", title: "Platform", width: 150, kind: "choice", options: platforms },
    ...(a.transactionType
      ? [{ key: "transactionType", title: "Transaction Type", width: 144, kind: "choice", options: ENTRY_TRANSACTION_TYPES.map((t) => ({ value: t, label: TRANSACTION_TYPE_LABEL[t] })) } satisfies SheetColumn]
      : []),
    ...(a.businessType
      ? [{ key: "businessType", title: "Business Type", width: 144, kind: "choice", options: ENTRY_BUSINESS_TYPES.map((t) => ({ value: t, label: BUSINESS_TYPE_LABEL[t] })) } satisfies SheetColumn]
      : []),
    ...(a.associates ? [{ key: "associateName", title: "Associate Name", width: 160, kind: "choice", options: named(a.associates, "associateName") } satisfies SheetColumn] : []),
    ...(a.cheque
      ? [
          { key: "chequeNo", title: "Cheque number", width: 136, kind: "text", max: 40, openWhen: { key: "platform", in: physical, why: "A cheque goes with a Physical entry" } } satisfies SheetColumn,
          { key: "chequeDate", title: "Cheque date", width: 126, kind: "date", openWhen: { key: "platform", in: physical, why: "A cheque goes with a Physical entry" } } satisfies SheetColumn,
        ]
      : []),
    { key: "notes", title: "Notes", width: 260, kind: "long", max: 4000 },
    { key: "rta", title: "RTA", width: 150, kind: "text", lock: "Decided by the registrar's records" },
  ];
}

/** One entry's changed cells as its form's save. An entry moved off Physical sheds its cheque, as on the form. */
export function entryRequests(id: string, to: Record<string, string>, was: Record<string, string>): SheetRequest[] {
  const keys = Object.keys(to);
  if (!keys.length) return [];
  const body: Record<string, unknown> = {};
  for (const k of keys) body[k] = k === "businessDate" || k === "status" ? to[k] : to[k] || null;
  const seen = new Set(keys);
  if ("platform" in to && !isPhysicalPlatform(to.platform)) {
    for (const k of ["chequeNo", "chequeDate"]) if (was[k]) { body[k] = null; seen.add(k); }
  }
  body.expected = Object.fromEntries([...seen].map((k) => [k, was[k] ?? ""]));
  return [{ url: `/api/business-entries/${id}`, method: "PATCH", body, keys }];
}
