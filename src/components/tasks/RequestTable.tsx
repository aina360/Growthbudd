"use client";

/**
 * The request table on the New task form and on a saved task ("Edit requests",
 * TaskRequestEditor) — a Zoho-style subform: one row per
 * request of the task's type (Financial, Non-financial or Insurance), each row
 * for the client or a member of their family. Only the columns the rows' requests use
 * are drawn; in a row whose request does not use a drawn column the cell
 * shows "—".
 * The rules (columns per request, task type, checklist, title) live in
 * lib/tasks/request-lines; this file only draws and edits the rows.
 *
 * Every select is native (ThemeSelect) and the scheme search floats, so
 * nothing is clipped by the table's horizontal scroll.
 */

import { Copy, Plus, Trash2 } from "lucide-react";
import { ThemeSelect } from "@/components/ui/ThemeSelect";
import { Select } from "@/components/ui/Select";
import { SchemeAutocomplete } from "@/components/mf/SchemeAutocomplete";
import { HeldSchemeCell, useHeldSchemes } from "@/components/tasks/HeldSchemeCell";
import { useBankChoices } from "@/components/investors/useBankChoices";
import { usePlatforms } from "@/components/tasks/usePlatforms";
import { requestAsksBank } from "@/lib/investors/bank-choice";
import { clearedHeld, heldColumnOf, heldKindOf } from "@/lib/tasks/held-schemes";
import { formatMoney } from "@/lib/format";
import { frequenciesFor, REQUEST_TYPE_BY_KEY, requestTypesFor, withSifRequests, type RequestType, type TaskCategory } from "@/lib/tasks/request-types";
import { emptyLine, lineNum, type FamilyMember, type LineValues } from "@/lib/tasks/line-values";
import { asksMode, lineColumnLabel, lineColumns, modeLabel, modeOptions, type ModeChoices } from "@/lib/tasks/request-lines";
import { useFirmFlag } from "@/components/common/FirmFlags";
import { ENTRY_ON_STATUS_FLAG, offersEntryStatus } from "@/lib/business/entry-on-status";
import { INSURANCE_TYPE_GROUPS, TRANSACT_THROUGH_OPTIONS, txnStatusChoices, txnStatusShown, hasTxnStatus, asksInsuranceType, asksOldNewDetails, asksPaymentMode, asksPlatform, asksStartDate, oldNewLabels, PAYMENT_MODE_OPTIONS, type TxnStatus } from "@/lib/tasks/request-table-rules";

export type RequestCategory = Exclude<TaskCategory, "general">;
type LineColumn = ReturnType<typeof lineColumns> extends Set<infer C> ? C : never;

const DAYS: [string, string][] = [["", "—"], ...Array.from({ length: 28 }, (_, i) => [String(i + 1), String(i + 1)] as [string, string])];
const CELL = "h-8 py-0 text-xs";
const NO_SCHEME = { schemeName: "", schemeCode: "", amcName: "", assetCategory: "", folio: "" };
const NO_FROM_SCHEME = { fromSchemeName: "", fromSchemeCode: "" };
/** How a request picks its schemes: which list of theirs, into which cell. */
const picks = (key: string) => `${heldKindOf(key)}/${heldColumnOf(key)}`;
const NA = <span className="block px-1 text-xs text-muted-foreground">—</span>;

export function RequestTable({
  lines,
  members,
  category,
  onChange,
  redemptionRoute = false,
  more = false,
  sipStartDate = false,
  bankChoice = false,
  platform = false,
  ownList = false,
  extraFinancial = false,
  trimFinancial = false,
  transactThrough = false,
  rowStatuses = false,
  sifRequests = false,
  sifSearch = false,
  transactionModes = false,
  noFinancialMode = false,
  serviceStatus = false,
  unmarked = "pending",
  forLead = false,
}: {
  /** The firm's moreServiceTypes flag. */
  more?: boolean;
  lines: LineValues[];
  /** The client and their family; more than one adds the Member column. */
  members: FamilyMember[];
  /** The task's type: only its requests are offered. */
  category: RequestCategory;
  onChange: (lines: LineValues[]) => void;
  /** The firm's `redemptionOnlineOffline` flag: a redemption row must say which. */
  redemptionRoute?: boolean;
  /** The firm's `sipStartDate` flag: a SIP registration row asks its start date. */
  sipStartDate?: boolean;
  /** The firm's `preferredBankChoice` flag: pick which of the member's banks to use. */
  bankChoice?: boolean;
  /** The firm's `taskPlatform` flag: a Financial row picks its platform. */
  platform?: boolean;
  /** The firm's `ownServiceList` flag: its own non-financial list, searchable. */
  ownList?: boolean;
  /** The firm's `extraFinancialRequests` flag: its own financial requests too, searchable. */
  extraFinancial?: boolean;
  /** The firm's `taskTransactThrough` flag: the platform box is Transact Through, with its own list. */
  transactThrough?: boolean;
  /** The firm's `taskRowWorkStatuses` flag: a row's status also offers the steps in between. */
  rowStatuses?: boolean;
  /** The firm's `trimmedFinancialList` flag: leaves out the standard requests its own stand in for. */
  trimFinancial?: boolean;
  /** The firm's `taskSifRequests` flag: SIF and SIF Redemption on the Financial list. */
  sifRequests?: boolean;
  /** The firm's `sifSchemes` flag: a SIF row searches the Scheme Master's SIF strategies. */
  sifSearch?: boolean;
  /** The firm's `taskTransactionMode` flag: a Financial row asks NSE / CAMS / Physical. */
  transactionModes?: boolean;
  /** The firm's `taskNoFinancialMode` flag: a Financial row has no Mode column. */
  noFinancialMode?: boolean;
  /** The firm's `taskServiceRowStatus` flag: a Non-financial row has a status too. */
  serviceStatus?: boolean;
  /** What a row with no status marked reads: the saved task's own, where they follow each other. */
  unmarked?: TxnStatus;
  /** The rows are for a lead: no member, and every scheme is searched (a lead holds none here). */
  forLead?: boolean;
}) {
  const entryStatus = useFirmFlag(ENTRY_ON_STATUS_FLAG);
  const modes: ModeChoices = { transactionModes };
  const modeAsked = (r: RequestType | undefined) => asksMode(r, { noFinancialMode, redemptionRoute });
  const family = members.length > 1;
  // What a request's scheme box holds: a picked fund, a SIF strategy, or a typed name.
  const boxOf = (r: RequestType) => (r.catalog !== false ? "fund" : sifSearch && r.business?.productType === "sif" ? "sif" : "typed");
  const defaultMember = members.find((m) => m.isSelf)?.id ?? members[0]?.id ?? "";
  const setLine = (i: number, patch: Partial<LineValues>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const total = lines.reduce((s, l) => s + (lineNum(l.amount) ?? 0), 0);
  const offered = withSifRequests(requestTypesFor(category, more, ownList, extraFinancial, trimFinancial), category, sifRequests);
  // A saved task may hold a request the firm's list no longer offers: it stays on the list.
  const options = [
    ...offered,
    ...[...new Set(lines.map((l) => l.requestKey))].map((k) => REQUEST_TYPE_BY_KEY[k]).filter((r): r is RequestType => !!r && !offered.some((o) => o.key === r.key)),
  ];
  const searchable = (ownList && category === "non_financial") || (extraFinancial && category === "financial") || category === "equity";
  // A redemption, a SIP stop … picks from what the row's member already has.
  const held = useHeldSchemes(lines.filter((l) => heldKindOf(l.requestKey)).map((l) => l.investorId || defaultMember));

  // The banks of each member a row asks one for; offered when they have any, even just one.
  const banks = useBankChoices(bankChoice ? lines.filter((l) => requestAsksBank(l.requestKey)).map((l) => l.investorId || defaultMember) : []);
  const banksOf = (l: LineValues) => banks[l.investorId || defaultMember] ?? [];
  const offersBank = (l: LineValues) => bankChoice && requestAsksBank(l.requestKey) && banksOf(l).length > 0;

  const firmPlatforms = usePlatforms(platform && !transactThrough);
  const platforms = transactThrough ? TRANSACT_THROUGH_OPTIONS : firmPlatforms;
  const platformName = transactThrough ? "Transact Through" : "Platform";

  // Only the columns some row's request uses.
  const picked = lines.map((l) => REQUEST_TYPE_BY_KEY[l.requestKey]).filter((r): r is RequestType => !!r);
  const used = new Set<LineColumn>(picked.flatMap((r) => [...lineColumns(r)]));
  const show = {
    oldNew: picked.some((r) => asksOldNewDetails(r.key)),
    insuranceType: picked.some((r) => asksInsuranceType(r.key)),
    scheme: used.has("scheme") || used.has("fromScheme"),
    amount: used.has("amount") || used.has("units"),
    day: used.has("sipDay") || used.has("frequency"),
    folio: used.has("folio"),
    mode: picked.some(modeAsked),
    startDate: sipStartDate && picked.some((r) => asksStartDate(r.key)),
    bank: lines.some(offersBank),
    platform: (platform || transactThrough) && picked.some((r) => asksPlatform(r.key)),
    payment: picked.some((r) => asksPaymentMode(r.key)),
    status: hasTxnStatus(undefined, category, serviceStatus),
  };
  /** One request's own label when every row using the column agrees, else the general one. */
  const head = (c: LineColumn, general: string) => {
    const labels = new Set(picked.filter((r) => lineColumns(r).has(c)).map((r) => lineColumnLabel(c, r, modes)));
    return labels.size === 1 ? [...labels][0] : general;
  };
  const amountHead = [used.has("amount") ? `${head("amount", "Amount")} (₹)` : "", used.has("units") ? "units" : ""].filter(Boolean).join(" / ");
  const dayHead = [used.has("sipDay") ? head("sipDay", "Day") : "", used.has("frequency") ? "frequency" : ""].filter(Boolean).join(" · ");
  const minWidth =
    360 + (family ? 160 : 0) + (show.insuranceType ? 180 : 0) + (show.scheme ? 280 : 0) + (show.amount ? 140 : 0) + (show.day ? 180 : 0) + (show.folio ? 140 : 0) + (show.mode ? 140 : 0) + (show.oldNew ? 440 : 0) + (show.startDate ? 150 : 0) + (show.bank ? 220 : 0) + (show.platform ? 160 : 0) + (show.payment ? 150 : 0) + (show.status ? (rowStatuses ? 180 : 140) : 0);
  /** Columns left of Amount, and right of it, for the total row. */
  const beforeAmount = 2 + (family ? 1 : 0) + (show.insuranceType ? 1 : 0) + (show.scheme ? 1 : 0);
  const afterAmount = 2 + (show.day ? 1 : 0) + (show.folio ? 1 : 0) + (show.mode ? 1 : 0) + (show.oldNew ? 2 : 0) + (show.startDate ? 1 : 0) + (show.bank ? 1 : 0) + (show.platform ? 1 : 0) + (show.payment ? 1 : 0) + (show.status ? 1 : 0);

  /** A new request keeps the row's member and drops what the request does not use. */
  const changeRequest = (i: number, key: string) => {
    const req = REQUEST_TYPE_BY_KEY[key];
    const cols = lineColumns(req);
    const l = lines[i];
    // A scheme picked from one of their lists does not carry to a request that picks differently.
    const otherList = picks(key) !== picks(l.requestKey) && !!(l.schemeName || l.fromSchemeName);
    setLine(i, {
      requestKey: key,
      ...(asksInsuranceType(key) ? {} : { insuranceType: "" }),
      ...(asksStartDate(key) ? {} : { startDate: "" }),
      ...(requestAsksBank(key) ? {} : { preferredBank: "" }),
      ...(asksPlatform(key) ? {} : { platform: "" }),
      ...(asksPaymentMode(key) ? {} : { paymentMode: "" as const }),
      ...(hasTxnStatus(key, category, serviceStatus) && (l.txnStatus !== "business_entry" || offersEntryStatus(key)) ? {} : { txnStatus: "" as const }),
      // Bank details never carry into an address change, or the other way.
      ...(key === l.requestKey ? {} : { oldDetails: "", newDetails: "" }),
      ...(cols.has("scheme") ? {} : { schemeName: "", schemeCode: "", amcName: "", assetCategory: "" }),
      ...(cols.has("fromScheme") ? {} : { fromSchemeName: "", fromSchemeCode: "" }),
      ...(cols.has("units") ? {} : { units: "", allUnits: false }),
      ...(cols.has("sipDay") ? {} : { sipDay: "" }),
      // Daily is a SIP's only: an STP or SWP row goes back to Monthly.
      ...(cols.has("frequency") ? { frequency: frequenciesFor(key).some(([f]) => f === l.frequency) ? l.frequency : "monthly" } : {}),
      ...(cols.has("amount") ? {} : { amount: "" }),
      ...(cols.has("folio") ? {} : { folio: "" }),
      // Online/Offline and Online/Physical KYC are different choices.
      mode: cols.has("mode") && modeOptions(key, modes).some(([m]) => m === l.mode) ? l.mode : "",
      // A PMS / AIF name is typed, a mutual fund or SIF is picked: never carry one into another.
      ...(req && REQUEST_TYPE_BY_KEY[l.requestKey] && boxOf(req) !== boxOf(REQUEST_TYPE_BY_KEY[l.requestKey])
        ? { schemeName: "", schemeCode: "", amcName: "", assetCategory: "" }
        : {}),
      ...(otherList ? { ...NO_SCHEME, ...NO_FROM_SCHEME } : {}),
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-medium">
          Requests <span className="text-destructive">*</span>
          <span className="ml-1.5 font-normal text-muted-foreground">
            · one row per {category === "financial" ? "transaction" : category === "insurance" ? "insurance request" : category === "equity" ? "equity request" : "service request"}
            {family ? ", for anyone in the family" : ""}
          </span>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="table-raw w-full border-collapse text-xs" style={{ minWidth }}>
          <thead className="bg-secondary text-left text-muted-foreground">
            <tr>
              <th className="w-8 px-2 py-2 font-medium">#</th>
              {family && <th className="w-40 px-2 py-2 font-medium">Member</th>}
              <th className="w-48 px-2 py-2 font-medium">Request</th>
              {show.insuranceType && <th className="w-44 px-2 py-2 font-medium">Insurance type</th>}
              {show.scheme && (
                <th className="px-2 py-2 font-medium" style={{ minWidth: 260 }}>
                  {head("scheme", "Scheme / product")}
                </th>
              )}
              {show.amount && <th className="w-32 px-2 py-2 font-medium">{amountHead}</th>}
              {show.day && <th className="w-44 px-2 py-2 font-medium">{dayHead}</th>}
              {show.startDate && <th className="w-36 px-2 py-2 font-medium">SIP Start Date</th>}
              {show.folio && <th className="w-32 px-2 py-2 font-medium">{head("folio", category === "insurance" ? "Policy no." : "Folio")}</th>}
              {show.bank && <th className="w-56 px-2 py-2 font-medium">Preferred bank</th>}
              {show.mode && <th className="w-32 px-2 py-2 font-medium">{head("mode", "Mode")}</th>}
              {show.platform && <th className="w-40 px-2 py-2 font-medium">{platformName}</th>}
              {show.payment && <th className="w-36 px-2 py-2 font-medium">Mode of Payment</th>}
              {show.oldNew && <th className="w-52 px-2 py-2 font-medium">Old details</th>}
              {show.oldNew && <th className="w-52 px-2 py-2 font-medium">New details</th>}
              {show.status && <th className="w-32 px-2 py-2 font-medium">Status</th>}
              <th className="w-44 px-2 py-2 font-medium">Note</th>
              {/* Stays in view while a wide row scrolls: Copy and Remove are never hidden. */}
              <th className="sticky right-0 w-16 bg-secondary px-2 py-2"><span className="sr-only">Row actions</span></th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const req = REQUEST_TYPE_BY_KEY[l.requestKey];
              const cols = lineColumns(req);
              return (
                <tr key={l.key} className="border-t border-border align-top">
                  <td className="px-2 py-2 pt-3.5 text-muted-foreground tabular-nums">{i + 1}</td>
                  {family && (
                    <td className="px-2 py-1.5">
                      <ThemeSelect
                        value={l.investorId || defaultMember}
                        // Another member holds other schemes and banks.
                        onChange={(v) => setLine(i, { investorId: v, ...(v !== (l.investorId || defaultMember) ? { ...clearedHeld(l.requestKey), preferredBank: "" } : {}) })}
                        className={CELL}
                        aria-label={`Row ${i + 1} member`}
                      >
                        {members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                            {m.role && m.role !== "—" ? ` (${m.role})` : ""}
                          </option>
                        ))}
                      </ThemeSelect>
                    </td>
                  )}
                  <td className="px-2 py-1.5">
                    {searchable ? (
                      <Select
                        size="sm"
                        searchable
                        searchPlaceholder="Search requests…"
                        value={l.requestKey}
                        onChange={(v) => changeRequest(i, v)}
                        options={options.map((r) => ({ value: r.key, label: r.label }))}
                        ariaLabel={`Row ${i + 1} request`}
                      />
                    ) : (
                      <ThemeSelect value={l.requestKey} onChange={(v) => changeRequest(i, v)} className={CELL} aria-label={`Row ${i + 1} request`}>
                        <option value="">Select…</option>
                        {options.map((r) => (
                          <option key={r.key} value={r.key}>
                            {r.label}
                          </option>
                        ))}
                      </ThemeSelect>
                    )}
                  </td>
                  {show.insuranceType && <td className="px-2 py-1.5">
                    {asksInsuranceType(l.requestKey) ? (
                      <ThemeSelect value={l.insuranceType} onChange={(v) => setLine(i, { insuranceType: v })} className={CELL} aria-label={`Row ${i + 1} insurance type`}>
                        <option value="">Select…</option>
                        {INSURANCE_TYPE_GROUPS.map((g) => (
                          <optgroup key={g.label} label={g.label}>
                            {g.options.map(([k, label]) => (
                              <option key={k} value={k}>
                                {label}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </ThemeSelect>
                    ) : (
                      NA
                    )}
                  </td>}
                  {show.scheme && <td className="px-2 py-1.5">
                    {cols.has("scheme") || cols.has("fromScheme") ? (
                      <div className="space-y-1.5">
                        {(["fromScheme", "scheme"] as const)
                          .filter((which) => cols.has(which))
                          .map((which) => {
                            const search = <SchemeCell which={which} req={req!} line={l} row={i} sifSearch={sifSearch} onChange={(p) => setLine(i, p)} />;
                            if (forLead || heldColumnOf(l.requestKey) !== which) return <div key={which}>{search}</div>;
                            const member = l.investorId || defaultMember;
                            return (
                              <HeldSchemeCell
                                key={`${which}:${l.requestKey}:${member}`}
                                kind={heldKindOf(l.requestKey)!}
                                label={which === "fromScheme" ? lineColumnLabel(which, req) : undefined}
                                clientPicked={!!member}
                                held={held[member]}
                                schemeName={which === "fromScheme" ? l.fromSchemeName : l.schemeName}
                                folio={l.folio}
                                row={i}
                                // The folio comes with the scheme. The registrar's own scheme code is not a
                                // Scheme Master code, so only the name travels.
                                onPick={(o) =>
                                  setLine(
                                    i,
                                    which === "fromScheme"
                                      ? { fromSchemeName: o.schemeName, fromSchemeCode: "", folio: o.folio }
                                      : { schemeName: o.schemeName, schemeCode: "", amcName: o.amcName, assetCategory: o.category, folio: o.folio },
                                  )
                                }
                                onClear={() => setLine(i, clearedHeld(l.requestKey))}
                                search={search}
                              />
                            );
                          })}
                      </div>
                    ) : (
                      NA
                    )}
                  </td>}
                  {show.amount && <td className="px-2 py-1.5">
                    {cols.has("amount") || cols.has("units") ? (
                      <div className="space-y-1.5">
                        {cols.has("amount") && (
                          <input
                            value={l.amount}
                            onChange={(e) => setLine(i, { amount: e.target.value })}
                            inputMode="decimal"
                            placeholder={lineColumnLabel("amount", req)}
                            aria-label={`Row ${i + 1} ${lineColumnLabel("amount", req)}`}
                            className={`input-base ${CELL} text-right tabular-nums`}
                          />
                        )}
                        {cols.has("units") && (
                          <div className="flex items-center gap-1.5">
                            <input
                              value={l.units}
                              onChange={(e) => setLine(i, { units: e.target.value })}
                              disabled={l.allUnits}
                              inputMode="decimal"
                              placeholder="Units"
                              aria-label={`Row ${i + 1} units`}
                              className={`input-base ${CELL} min-w-0 flex-1 text-right tabular-nums`}
                            />
                            <label className="flex shrink-0 cursor-pointer items-center gap-1 text-2xs" title="All units">
                              <input type="checkbox" checked={l.allUnits} onChange={(e) => setLine(i, { allUnits: e.target.checked })} />
                              All
                            </label>
                          </div>
                        )}
                      </div>
                    ) : (
                      NA
                    )}
                  </td>}
                  {show.day && <td className="px-2 py-1.5">
                    {cols.has("sipDay") || cols.has("frequency") ? (
                      <div className="flex gap-1.5">
                        {cols.has("sipDay") && l.frequency !== "daily" && (
                          <ThemeSelect value={l.sipDay} onChange={(v) => setLine(i, { sipDay: v })} options={DAYS} className={`${CELL} pr-7`} wrapperClassName="w-16 shrink-0" aria-label={`Row ${i + 1} ${lineColumnLabel("sipDay", req)}`} />
                        )}
                        {cols.has("frequency") && (
                          <ThemeSelect value={l.frequency} onChange={(v) => setLine(i, { frequency: v, ...(v === "daily" ? { sipDay: "" } : {}) })} options={frequenciesFor(l.requestKey)} className={`${CELL} pr-7`} wrapperClassName="min-w-0 flex-1" aria-label={`Row ${i + 1} frequency`} />
                        )}
                      </div>
                    ) : (
                      NA
                    )}
                  </td>}
                  {show.startDate && <td className="px-2 py-1.5">
                    {asksStartDate(l.requestKey) ? (
                      <input
                        type="date"
                        value={l.startDate}
                        onChange={(e) => setLine(i, { startDate: e.target.value })}
                        aria-label={`Row ${i + 1} SIP start date`}
                        className={`input-base ${CELL}`}
                      />
                    ) : (
                      NA
                    )}
                  </td>}
                  {show.folio && <td className="px-2 py-1.5">
                    {cols.has("folio") ? (
                      <input
                        value={l.folio}
                        onChange={(e) => setLine(i, { folio: e.target.value })}
                        maxLength={60}
                        placeholder={lineColumnLabel("folio", req)}
                        aria-label={`Row ${i + 1} ${lineColumnLabel("folio", req)}`}
                        className={`input-base ${CELL}`}
                      />
                    ) : (
                      NA
                    )}
                  </td>}
                  {show.bank && <td className="px-2 py-1.5">
                    {offersBank(l) ? (
                      <ThemeSelect value={l.preferredBank} onChange={(v) => setLine(i, { preferredBank: v })} className={CELL} aria-label={`Row ${i + 1} preferred bank`}>
                        <option value="">Choose bank…</option>
                        {banksOf(l).map((b) => (
                          <option key={b} value={b}>
                            {b}
                          </option>
                        ))}
                      </ThemeSelect>
                    ) : (
                      NA
                    )}
                  </td>}
                  {show.mode && <td className="px-2 py-1.5">
                    {modeAsked(req) ? (
                      <ThemeSelect value={l.mode} onChange={(v) => setLine(i, { mode: v as LineValues["mode"] })} className={CELL} aria-label={`Row ${i + 1} ${lineColumnLabel("mode", req, modes)}`}>
                        <option value="">{req?.key === "kyc_renewal" ? "Which KYC?" : redemptionRoute && req?.key === "redemption" ? "Choose…" : "Not set"}</option>
                        {/* A choice the row already holds stays on offer, even one this firm no longer lists. */}
                        {[
                          ...modeOptions(l.requestKey, modes),
                          ...(l.mode && !modeOptions(l.requestKey, modes).some(([k]) => k === l.mode) ? [[l.mode, modeLabel(l.requestKey, l.mode)] as const] : []),
                        ].map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </ThemeSelect>
                    ) : (
                      NA
                    )}
                  </td>}
                  {show.platform && <td className="px-2 py-1.5">
                    {asksPlatform(l.requestKey) ? (
                      <ThemeSelect value={l.platform} onChange={(v) => setLine(i, { platform: v })} className={CELL} aria-label={`Row ${i + 1} ${platformName.toLowerCase()}`}>
                        <option value="">Not set</option>
                        {/* One the row already holds stays on offer, listed or not. */}
                        {[...platforms, ...(l.platform && !platforms.includes(l.platform) ? [l.platform] : [])].map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </ThemeSelect>
                    ) : (
                      NA
                    )}
                  </td>}
                  {show.payment && <td className="px-2 py-1.5">
                    {asksPaymentMode(l.requestKey) ? (
                      <ThemeSelect value={l.paymentMode} onChange={(v) => setLine(i, { paymentMode: v as LineValues["paymentMode"] })} className={CELL} aria-label={`Row ${i + 1} mode of payment`}>
                        <option value="">Select…</option>
                        {PAYMENT_MODE_OPTIONS.map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </ThemeSelect>
                    ) : (
                      NA
                    )}
                  </td>}
                  {show.oldNew &&
                    (["old", "new"] as const).map((side) => {
                      const field = side === "old" ? "oldDetails" : "newDetails";
                      return (
                        <td key={side} className="px-2 py-1.5">
                          {asksOldNewDetails(l.requestKey) ? (
                            <textarea
                              value={l[field]}
                              onChange={(e) => setLine(i, { [field]: e.target.value })}
                              rows={2}
                              maxLength={500}
                              placeholder={oldNewLabels(l.requestKey)[side]}
                              aria-label={`Row ${i + 1} ${oldNewLabels(l.requestKey)[side]}`}
                              className="input-base min-h-14 py-1.5 text-xs"
                            />
                          ) : (
                            NA
                          )}
                        </td>
                      );
                    })}
                  {show.status && <td className="px-2 py-1.5">
                    {hasTxnStatus(l.requestKey, category, serviceStatus) ? (
                      <ThemeSelect
                        value={txnStatusShown(rowStatuses, l.txnStatus || unmarked)}
                        onChange={(v) => setLine(i, { ...(l.booked === false ? { booked: undefined } : {}), txnStatus: v === "pending" ? "" : (v as LineValues["txnStatus"]) })}
                        options={txnStatusChoices(rowStatuses, l.txnStatus || unmarked, entryStatus && offersEntryStatus(l.requestKey, forLead))}
                        className={CELL}
                        aria-label={`Row ${i + 1} transaction status`}
                      />
                    ) : (
                      NA
                    )}
                  </td>}
                  <td className="px-2 py-1.5">
                    <input
                      value={l.note}
                      onChange={(e) => setLine(i, { note: e.target.value })}
                      maxLength={300}
                      placeholder="Optional"
                      aria-label={`Row ${i + 1} note`}
                      className={`input-base ${CELL}`}
                    />
                  </td>
                  <td className="sticky right-0 bg-card px-1 py-1.5">
                    <div className="flex items-center">
                      <button
                        type="button"
                        className="btn-icon text-muted-foreground"
                        title="Copy this row"
                        aria-label={`Copy row ${i + 1}`}
                        onClick={() => onChange([...lines.slice(0, i + 1), { ...l, key: emptyLine().key, txnStatus: "", booked: undefined }, ...lines.slice(i + 1)])}
                      >
                        <Copy className="size-3.5" />
                      </button>
                      {lines.length > 1 && (
                        <button
                          type="button"
                          className="btn-icon text-muted-foreground hover:text-destructive"
                          title="Remove this row"
                          aria-label={`Remove row ${i + 1}`}
                          onClick={() => onChange(lines.filter((_, j) => j !== i))}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
          {total > 0 && show.amount && (
            <tfoot>
              <tr className="border-t border-border bg-secondary/40 font-medium">
                <td className="px-2 py-2" colSpan={beforeAmount}>
                  Total
                </td>
                <td className="px-2 py-2 text-right tabular-nums">{formatMoney(total)}</td>
                <td colSpan={afterAmount} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <button
        type="button"
        onClick={() => onChange([...lines, emptyLine(lines[lines.length - 1]?.investorId || defaultMember)])}
        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
      >
        <Plus className="size-3.5" /> Add row
      </button>
    </div>
  );
}

function SchemeCell({
  which,
  req,
  line,
  row,
  sifSearch,
  onChange,
}: {
  which: "scheme" | "fromScheme";
  req: RequestType;
  line: LineValues;
  row: number;
  sifSearch: boolean;
  onChange: (p: Partial<LineValues>) => void;
}) {
  const name = which === "scheme" ? line.schemeName : line.fromSchemeName;
  const label = lineColumnLabel(which, req);
  if (sifSearch && which === "scheme" && req.business?.productType === "sif") {
    // A strategy not in the Scheme Master (not synced yet, or new) can still be typed.
    return (
      <SchemeAutocomplete
        size="sm"
        floating
        sifOnly
        allowFreeText
        defaultValue={name}
        placeholder="Search SIF strategies…"
        onQueryChange={(v) => onChange({ schemeName: v.slice(0, 250), schemeCode: "", amcName: "", assetCategory: "" })}
        onSelect={(s) => onChange({ schemeName: s.schemeName, schemeCode: s.schemeCode, amcName: s.amc ?? "", assetCategory: s.category ?? "" })}
      />
    );
  }
  if (req.catalog === false) {
    return (
      <input
        value={name}
        onChange={(e) => onChange({ schemeName: e.target.value, schemeCode: "" })}
        maxLength={250}
        placeholder={req.business?.productType === "sif" ? "SIF strategy" : req.key === "aif" ? "AIF name" : "PMS strategy / provider"}
        aria-label={`Row ${row + 1} ${label}`}
        className={`input-base ${CELL}`}
      />
    );
  }
  return (
    <div>
      {req.rowFields.includes("fromScheme") && <div className="mb-0.5 text-2xs text-muted-foreground">{label}</div>}
      <SchemeAutocomplete
        size="sm"
        floating
        defaultValue={name}
        placeholder="Search schemes…"
        onClear={() =>
          onChange(which === "scheme" ? { schemeName: "", schemeCode: "", amcName: "", assetCategory: "" } : { fromSchemeName: "", fromSchemeCode: "" })
        }
        onSelect={(s) =>
          onChange(
            which === "scheme"
              ? { schemeName: s.schemeName, schemeCode: s.schemeCode, amcName: s.amc ?? "", assetCategory: s.category ?? "" }
              : { fromSchemeName: s.schemeName, fromSchemeCode: s.schemeCode },
          )
        }
      />
    </div>
  );
}
