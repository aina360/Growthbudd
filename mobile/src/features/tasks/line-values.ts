/**
 * The New task request table as edited on the phone (flag `taskRequestTable`,
 * CRM ddb7893c) — the web RequestTable's row state and the form's
 * `tableLines()`, pure so they are tested. The rules themselves (columns per
 * request, task type, checklist, title, total, mode) are request-lines.ts,
 * the verbatim copy.
 */

import { frequenciesFor, REQUEST_TYPE_BY_KEY, type TaskCategory } from "./request-types";
import { lineColumns, lineProblem, modeOptions, type LineMode, type ModeChoices, type RequestLine } from "./request-lines";

/** A row as edited (strings, so a half-typed number survives). */
export type LineValues = {
  key: string;
  investorId: string;
  requestKey: string;
  schemeCode: string;
  schemeName: string;
  amcName: string;
  assetCategory: string;
  fromSchemeCode: string;
  fromSchemeName: string;
  amount: string;
  units: string;
  allUnits: boolean;
  folio: string;
  sipDay: string;
  frequency: string;
  mode: "" | LineMode;
  note: string;
};

/** GET /api/investors/[id]/family-members — the client and the family members the viewer can open. */
export type FamilyMember = { id: string; name: string; role: string; isSelf: boolean };

/** The table holds at most this many rows (the API's limit). */
export const MAX_LINES = 50;

let seq = 0;
export const emptyLine = (investorId = "", requestKey = ""): LineValues => ({
  key: `l${++seq}`,
  investorId,
  requestKey,
  schemeCode: "",
  schemeName: "",
  amcName: "",
  assetCategory: "",
  fromSchemeCode: "",
  fromSchemeName: "",
  amount: "",
  units: "",
  allUnits: false,
  folio: "",
  sipDay: "",
  frequency: "monthly",
  mode: "",
  note: "",
});

/** The same row again, right below it (web "Copy this row"). */
export const copyLine = (l: LineValues): LineValues => ({ ...l, key: emptyLine().key });

/** Parse a typed rupee / unit figure ("5,00,000" → 500000); null when blank or bad. */
export const lineNum = (s: string): number | null => {
  const t = s.replace(/,/g, "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** A new request keeps the row's member and drops what the request does not use (web changeRequest). */
export function changeLineRequest(l: LineValues, key: string, modes: ModeChoices = {}): LineValues {
  const req = REQUEST_TYPE_BY_KEY[key];
  const cols = lineColumns(req);
  const prev = REQUEST_TYPE_BY_KEY[l.requestKey];
  const clearScheme = { schemeName: "", schemeCode: "", amcName: "", assetCategory: "" };
  return {
    ...l,
    requestKey: key,
    ...(cols.has("scheme") ? {} : clearScheme),
    ...(cols.has("fromScheme") ? {} : { fromSchemeName: "", fromSchemeCode: "" }),
    ...(cols.has("units") ? {} : { units: "", allUnits: false }),
    ...(cols.has("sipDay") ? {} : { sipDay: "" }),
    // Daily is a SIP's only: an STP or SWP row goes back to Monthly.
    ...(cols.has("frequency") ? { frequency: frequenciesFor(key).some(([f]) => f === l.frequency) ? l.frequency : "monthly" } : {}),
    ...(cols.has("amount") ? {} : { amount: "" }),
    ...(cols.has("folio") ? {} : { folio: "" }),
    // Online/Offline and Online/Physical KYC are different choices.
    mode: cols.has("mode") && modeOptions(key, modes).some(([m]) => m === l.mode) ? l.mode : "",
    // A PMS / AIF name is typed, a mutual fund is picked: never carry one into the other.
    ...(req && prev && (req.catalog === false) !== (prev.catalog === false) ? clearScheme : {}),
  };
}

/** Changing the task's type: rows of another type go (who each is for stays); never an empty table. */
export function keepLinesForCategory(lines: LineValues[], category: TaskCategory, fallbackInvestorId: string): LineValues[] {
  const kept = lines.filter((l) => !l.requestKey || REQUEST_TYPE_BY_KEY[l.requestKey]?.category === category);
  return kept.length ? kept : [emptyLine(lines[0]?.investorId || fallbackInvestorId)];
}

/** Rows for someone no longer in the member list move to the client. */
export function reassignToMembers(lines: LineValues[], members: FamilyMember[], clientId: string): LineValues[] {
  const ids = new Set(members.map((m) => m.id));
  let changed = false;
  const out = lines.map((l) => {
    if (ids.has(l.investorId)) return l;
    if (l.investorId === clientId) return l;
    changed = true;
    return { ...l, investorId: clientId };
  });
  return changed ? out : lines;
}

/** The rows as the API takes them (meta.request.lines), or the first problem in the table's own words. */
export function tableLines(lines: LineValues[], client: { id: string; name: string } | null, members: FamilyMember[], /** With no client, where the firm takes a lead's requests (flag taskLeadRequests). */ lead: { name: string } | null = null): { lines: RequestLine[] } | { error: string } {
  if (!client && !lead) return { error: "Pick the client these requests are for." };
  const used = lines.filter((l) => l.requestKey || l.schemeName.trim() || l.amount.trim());
  if (!used.length) return { error: "Add at least one request." };
  const out: RequestLine[] = [];
  for (const [i, l] of used.entries()) {
    const cols = lineColumns(REQUEST_TYPE_BY_KEY[l.requestKey]);
    const amount = lineNum(l.amount);
    const units = lineNum(l.units);
    if ((cols.has("amount") && l.amount.trim() && amount == null) || (cols.has("units") && !l.allUnits && l.units.trim() && units == null)) {
      return { error: `Row ${i + 1}: enter amounts and units as numbers.` };
    }
    const who = client ? l.investorId || client.id : "";
    const line: RequestLine = {
      investorId: who,
      investorName: members.find((m) => m.id === who)?.name ?? (client ?? lead)!.name,
      requestKey: l.requestKey,
      ...(cols.has("scheme") && l.schemeName.trim()
        ? {
            schemeName: l.schemeName.trim().slice(0, 250),
            ...(l.schemeCode ? { schemeCode: l.schemeCode } : {}),
            ...(l.amcName ? { amcName: l.amcName } : {}),
            ...(l.assetCategory ? { assetCategory: l.assetCategory } : {}),
          }
        : {}),
      ...(cols.has("fromScheme") && l.fromSchemeName.trim()
        ? { fromSchemeName: l.fromSchemeName.trim(), ...(l.fromSchemeCode ? { fromSchemeCode: l.fromSchemeCode } : {}) }
        : {}),
      ...(cols.has("amount") && amount != null ? { amount } : {}),
      ...(cols.has("units") && l.allUnits ? { allUnits: true } : {}),
      ...(cols.has("units") && !l.allUnits && units != null ? { units } : {}),
      ...(cols.has("folio") && l.folio.trim() ? { folio: l.folio.trim().slice(0, 60) } : {}),
      ...(cols.has("sipDay") && l.sipDay ? { sipDay: l.sipDay } : {}),
      ...(cols.has("frequency") && l.frequency ? { frequency: l.frequency } : {}),
      ...(cols.has("mode") && l.mode ? { mode: l.mode } : {}),
      ...(l.note.trim() ? { note: l.note.trim().slice(0, 300) } : {}),
    };
    const problem = lineProblem(line, i, !client);
    if (problem) return { error: problem };
    out.push(line);
  }
  return { lines: out };
}
