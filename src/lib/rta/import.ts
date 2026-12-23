/**
 * RTA reverse-feed — import / upsert service.
 *
 * Takes the normalized `RtaFolioRecord[]` from a parser and syncs them into the
 * CRM: upsert investors (by PAN) and folios (by AMC + folio number).
 *
 * Sync rules (the RTA is authoritative for the *master*, the CRM owns the
 * *relationship*):
 *   · Investor upsert FILLS contact / KYC / address / nominee / bank fields from
 *     the feed but NEVER clobbers CRM-owned fields (rmId, tags, riskProfile,
 *     aum, serviceTier, status, notes, health, clientCategory). Blank feed values
 *     never overwrite existing data.
 *   · Folios are feed-owned — amcName / rta / schemes / investorId are overwritten.
 *   · Rows without a PAN cannot resolve an investor and are skipped + counted.
 *   · Idempotent: re-importing the same file updates in place, never duplicates.
 *
 * Pass `dryRun: true` to compute the would-create / would-update counts via
 * read-only SELECTs without writing anything (powers the upload Preview).
 */

import { and, eq, inArray, sql } from "drizzle-orm";
import { investors, folios as foliosTable } from "@/db/schema";
import type { RtaBank, RtaFolioRecord } from "./types";
import { mergeBanks } from "./bank-merge";
import { PREFERRED_BANK_FLAG } from "@/lib/investors/bank-choice";
import { resolveSchemeIdentity } from "./resolve-scheme";
import { ownersOfFolios, releaseFormerOwners } from "./former-owners";
import { fillCityStateFromPincode } from "@/lib/pincode/fill";
import { followMerges, nameMatchKey, panClientByNameAndContact, resolveBusinessClients, resolveNoPanClients, resolvePanClients, type ClientHint } from "./client-match";
import { BUSINESS_TYPE, isBusinessType } from "@/lib/investors/business-record";
import { adoptBusinessRecords, moveFoliolessHistory } from "./business-split";
import { randomUUID } from "node:crypto";
import { STATEMENT_ROLL_FLAG, invalidateStatementDates } from "@/lib/finance/valuation";
import { autoFamiliesAllowed } from "@/lib/families/auto";
import { familyCodeNumber, formatFamilyCode, nextFamilyCode } from "@/lib/families/code";
import { familyDetailsFromHead } from "@/lib/families/from-head";
import { loadFamilySettings } from "@/lib/families/master";
import { familyNameForHead } from "@/lib/families/naming";
import { applyHeadRmToMembers } from "@/lib/families/head-rm";
import { applyFamilySharedDetails } from "@/lib/families/shared-details";

/**
 * Build a Postgres array literal that binds a JS array as ONE array value.
 *
 * Interpolating a JS array directly (`unnest(${arr}::uuid[])`) makes Drizzle
 * expand it to a *parenthesised parameter list* `($1, $2, …)`, so the SQL
 * becomes `unnest(($1,…)::uuid[])` — casting a ROW to an array, which Postgres
 * rejects ("UPDATE … FROM (SELECT unnest(($1,$2,…)…" → failed query). Wrapping
 * the params in `ARRAY[$1, $2, …]::type[]` is the correct array constructor.
 */
function pgArray(values: (string | null)[], pgType: "uuid" | "date" | "text") {
  return sql`ARRAY[${sql.join(values.map((v) => sql`${v}`), sql`, `)}]::${sql.raw(pgType)}[]`;
}

export type RtaImportSummary = {
  dryRun: boolean;
  rta: string;
  reportType: string;
  investors: {
    total: number;
    created: number;
    updated: number;
    minors: number;
    /** Existing clients the firm entered without a PAN, matched by name. */
    matchedByName?: number;
  };
  folios: { total: number; created: number; updated: number; skippedNoPan: number };
  schemes: number;
  /** Total market value across the feed (holdings imports only). */
  aum?: number;
  amcs: { code: string; name: string; folios: number }[];
};

// Drizzle transaction — typed loosely to match the codebase's withTenant callers.
type Tx = any;

const chunk = <T,>(arr: T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
};

export async function importRtaFolios(
  tx: Tx,
  tenantId: string,
  records: RtaFolioRecord[],
  opts: {
    dryRun?: boolean;
    assignRmId?: string | null;
    reportType?: string;
    kind?: "master" | "holdings" | "full";
    quotaCap?: number;
    /** Called after each upsert batch so the worker can report live progress. */
    onProgress?: (phase: "clients" | "folios", done: number, total: number) => void;
  } = {}
): Promise<RtaImportSummary> {
  const dryRun = !!opts.dryRun;
  const kind = opts.kind ?? "master";
  const rta = records[0]?.rta ?? "kfintech";

  // ── 0. Resolve canonical AMC + scheme names (and the AMFI scheme code, which
  //       unlocks live-NAV valuation) from the AMFI master via ISIN / name. This
  //       turns "P"/"K"/"117" into real AMC names and the file's descriptions
  //       into canonical scheme names. Read-only, so it runs for dry-run too.
  await resolveSchemeIdentity(tx, records);

  // ── 0a. Per-firm rules. A holding keeps the date its balance runs to only for
  //        a firm whose AUM rolls forward between statements (valuation.ts).
  const flags = ((await tx.execute(sql`
    SELECT feature_flags_override AS f FROM subscriptions WHERE tenant_id = ${tenantId}::uuid LIMIT 1
  `)).rows[0] as { f?: Record<string, unknown> | null } | undefined)?.f ?? {};
  const dated = flags[STATEMENT_ROLL_FLAG] === true;
  const nameInKey = flags.rtaNameInKey === true;
  // A firm that picks a bank per transaction keeps every one (bank-merge.ts).
  const keepBanks = flags[PREFERRED_BANK_FLAG] === true && kind !== "holdings";
  for (const r of records) for (const s of r.schemes) {
    if (dated && s.balanceAsOf && s.units != null) s.snapshotDate = s.balanceAsOf;
    delete s.balanceAsOf;
  }
  if (dated) invalidateStatementDates(tenantId);

  // ── 0b. A row with a pincode and no city / state gets them from the pincode
  //        (lib/pincode/fill.ts) — blanks only, never what the file or the
  //        firm wrote. Not for a dry run: it calls India Post.
  if (!dryRun) await fillCityStateFromPincode(records.map((r) => r.investor?.address));

  // ── 1. Resolve each folio to a CLIENT. Adults key on PAN. A minor folio is
  //       operated under a guardian and has no PAN of its own, so it keys on a
  //       deterministic synthetic id (guardian PAN + minor name) — it is NEVER
  //       merged into the guardian's own PAN. Each guardian is ensured to exist
  //       as their own client (stubbed from name if they don't otherwise appear).
  const slug = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
  // For a PAN-less adult folio, derive a deterministic NATURAL key (mobile, else
  // email, else name) so the holding still imports (pan stays NULL — we never
  // fabricate a PAN) and the same person's PAN-less folios group together.
  //
  // With rtaNameInKey the NAME is part of the key: a family shares one mobile,
  // so the mobile alone put every member's folios on whoever came first (Investment
  // Options, 2026-12-11: a child's ₹12.57 L on her father's record).
  const naturalKeyFor = (inv: RtaFolioRecord["investor"]): string | null => {
    const mobile = (inv.mobile ?? "").replace(/\D/g, "").slice(-10);
    if (nameInKey) {
      const n = nameMatchKey(inv.name).replace(/ /g, "");
      if (!n) return null;
      const contact = mobile.length === 10 ? `M${mobile}` : (inv.email ?? "").trim() ? `E${inv.email!.trim().toLowerCase()}` : "";
      return contact ? `${contact}|N${n}` : `N${n}`;
    }
    if (mobile.length === 10) return `M${mobile}`;
    const email = (inv.email ?? "").trim().toLowerCase();
    if (email) return `E${email}`;
    const n = slug(inv.name ?? "");
    return n ? `N${n}` : null;
  };
  const clientKeyFor = (
    inv: RtaFolioRecord["investor"]
  ): { key: string | null; isMinor: boolean; guardianPan: string | null; noPan: boolean } => {
    const isMinor = inv.category === "minor" || !!inv.isMinor;
    if (isMinor) {
      const gp = (inv.guardianPan ?? "").toUpperCase().trim() || null;
      const own = inv.pan ? inv.pan.toUpperCase() : null;
      // ALWAYS "MINOR:"-prefixed so a minor key can never equal an adult's plain
      // PAN. Scope by guardian PAN + name when available, else the minor's own
      // PAN. If neither exists, fall back to a natural key (PAN-less import)
      // rather than dropping the holding.
      const key = gp && inv.name ? `MINOR:${gp}:${slug(inv.name)}` : own ? `MINOR:${own}` : null;
      if (key) return { key, isMinor: true, guardianPan: gp, noPan: false };
      const nk = naturalKeyFor(inv);
      return { key: nk ? `NOPAN:${nk}` : null, isMinor: true, guardianPan: gp, noPan: !!nk };
    }
    if (inv.pan) return { key: inv.pan.toUpperCase(), isMinor: false, guardianPan: null, noPan: false };
    // No PAN: import with pan NULL, keyed on a natural id (mobile / email / name),
    // NOPAN:-prefixed so it can never collide with a real PAN. A row with NO
    // identity at all (no PAN, name, mobile, or email) is a data-gap folio, not a
    // client — skip it rather than create a nameless "Unnamed" stub.
    const nk = naturalKeyFor(inv);
    return { key: nk ? `NOPAN:${nk}` : null, isMinor: false, guardianPan: null, noPan: !!nk };
  };

  type ClientEntry = {
    inv: RtaFolioRecord["investor"];
    isMinor: boolean;
    nominees: RtaFolioRecord["nominees"];
    bank: RtaFolioRecord["bank"];
    /** The bank of every folio row, repeats and blanks included. */
    banks: RtaBank[];
  };
  const clientByKey = new Map<string, ClientEntry>();
  const recordKeys: (string | null)[] = []; // client key per record, by index
  const minorGuardianPan = new Map<string, string>(); // minor key -> guardian PAN
  const guardianNames = new Map<string, string>(); // guardian PAN -> name
  const noPanKeys = new Set<string>(); // keys whose client has NO PAN (pan stays NULL)
  let skippedNoPan = 0;

  // A sole proprietorship invests on its owner's PAN and is its OWN client
  // (lib/investors/business-record): its rows key on "BIZ:<PAN>". A row that
  // does not say its tax status (a holdings statement) stays with the business
  // when the business already holds that folio, or is all the PAN has.
  const BIZ = "BIZ:";
  const adultPan = (inv: RtaFolioRecord["investor"]) =>
    inv.pan && inv.category !== "minor" && !inv.isMinor ? inv.pan.toUpperCase() : null;
  const bizNow = await resolveBusinessClients(tx, tenantId, records.map((r) => adultPan(r.investor) ?? ""));
  const bizFolios = new Set<string>(); // "client id::folio number"
  const hasOwner = new Set<string>();
  if (bizNow.size) {
    for (const part of chunk([...bizNow.values()], 500)) {
      const rows = await tx.execute(sql`
        SELECT investor_id, folio_number FROM folios
         WHERE tenant_id = ${tenantId}::uuid AND investor_id IN (${sql.join(part.map((id) => sql`${id}::uuid`), sql`, `)})
      `);
      for (const f of rows.rows as { investor_id: string; folio_number: string }[]) bizFolios.add(`${f.investor_id}::${f.folio_number}`);
    }
    const owners = await resolvePanClients(tx, tenantId, [...bizNow.keys()], { write: false });
    for (const pan of owners.ids.keys()) hasOwner.add(pan);
  }
  const keyOf = (r: RtaFolioRecord) => {
    const found = clientKeyFor(r.investor);
    const pan = adultPan(r.investor);
    if (!pan || found.key !== pan) return found;
    const biz = bizNow.get(pan);
    const business = isBusinessType(r.investor.category) ||
      (!r.investor.taxStatus && !!biz && (bizFolios.has(`${biz}::${r.folioNumber}`) || !hasOwner.has(pan)));
    return business ? { ...found, key: `${BIZ}${pan}` } : found;
  };

  for (const r of records) {
    const { key, isMinor, guardianPan, noPan } = keyOf(r);
    recordKeys.push(key);
    if (!key) {
      skippedNoPan++;
      continue;
    }
    if (noPan) noPanKeys.add(key);
    if (!clientByKey.has(key)) clientByKey.set(key, { inv: { ...r.investor }, isMinor, nominees: r.nominees, bank: r.bank, banks: [] });
    else {
      // A client's folios are separate records and the FIRST one decided the KYC status, so a client
      // whose first folio row carried no flag (another AMC, a blank cell) was imported "pending" although
      // a later folio said KYC OK. KYC is the client's: verified if ANY of their records says so.
      const have = clientByKey.get(key)!.inv;
      if (r.investor.kycVerified && !have.kycVerified) have.kycVerified = true;
      if (!have.ckycNumber && r.investor.ckycNumber) have.ckycNumber = r.investor.ckycNumber;
    }
    clientByKey.get(key)!.banks.push(r.bank ?? {});
    if (isMinor && guardianPan) {
      minorGuardianPan.set(key, guardianPan);
      if (r.investor.guardianName && !guardianNames.get(guardianPan)) guardianNames.set(guardianPan, r.investor.guardianName);
      else if (!guardianNames.has(guardianPan)) guardianNames.set(guardianPan, "");
    }
  }
  // Ensure every guardian exists as an adult client.
  for (const [gp, gname] of guardianNames) {
    if (!clientByKey.has(gp)) {
      clientByKey.set(gp, {
        inv: { pan: gp, name: gname || gp, nameAsPerPan: gname || undefined, category: "individual" },
        isMinor: false,
        nominees: [],
        bank: {},
        banks: [],
      });
    }
  }
  const pans = [...clientByKey.keys()];
  // PAN-bearing keys (real PANs + MINOR: synthetic ids) go in the `pan` column;
  // NOPAN: keys are stored separately with pan NULL.
  const bizKeys = pans.filter((k) => k.startsWith(BIZ));
  const panKeys = pans.filter((k) => !noPanKeys.has(k) && !k.startsWith(BIZ));
  const noPanList = pans.filter((k) => noPanKeys.has(k));
  const minorsCount = [...clientByKey.values()].filter((c) => c.isMinor).length;

  // ── 2. Which existing client each key belongs to. Not a bare `pan IN (…)`:
  //       that misses the firm's own Excel-loaded clients (dedup_pan = false)
  //       and lands on records an operator merged away — both of which made
  //       this import create a second client for someone the book already had.
  //       See lib/rta/client-match.ts. Writes only outside a dry run.
  const hints = new Map<string, ClientHint>();
  for (const [key, entry] of clientByKey) {
    hints.set(key, { name: entry.inv.name, dob: entry.inv.dob ?? null, isMinor: entry.isMinor });
  }
  const panRes = await resolvePanClients(tx, tenantId, panKeys, { write: !dryRun, hints });
  const noPanRes = await resolveNoPanClients(tx, tenantId, noPanList, { write: !dryRun, hints });
  if (nameInKey) {
    // The same person already in the book WITH a PAN: same name, same mobile or email.
    const open = noPanList.filter((k) => !noPanRes.ids.has(k)).map((k) => ({ key: k, ...clientByKey.get(k)!.inv }));
    for (const [key, id] of await panClientByNameAndContact(tx, tenantId, open)) {
      noPanRes.ids.set(key, id);
      noPanRes.known.add(key);
      noPanRes.mappedOnly.add(key);
    }
  }
  const existingPans = panRes.known;
  const existingNoPan = noPanRes.known;

  // The business's record: the one it has, else a record that only ever held
  // the business's folios, else a new one (made below).
  const bizIds = new Map<string, string>(); // BIZ key → client id
  for (const key of bizKeys) {
    const id = bizNow.get(key.slice(BIZ.length));
    if (id) bizIds.set(key, id);
  }
  const numbersByKey = new Map<string, Set<string>>();
  records.forEach((r, i) => {
    const k = recordKeys[i];
    if (!k?.startsWith(BIZ)) return;
    numbersByKey.set(k, (numbersByKey.get(k) ?? new Set()).add(r.folioNumber));
  });
  const adoptable = new Map(
    bizKeys
      .filter((k) => !bizIds.has(k) && !clientByKey.has(k.slice(BIZ.length)))
      .map((k) => [k.slice(BIZ.length), numbersByKey.get(k)!] as const),
  );
  for (const [pan, id] of await adoptBusinessRecords(tx, tenantId, adoptable, { write: !dryRun })) bizIds.set(`${BIZ}${pan}`, id);
  const bizNew = bizKeys.filter((k) => !bizIds.has(k));

  // ── 2a. A row with no PAN never takes a folio away from a real client. ─────
  //       Its key is only an email / mobile / name, and an email is shared by
  //       a whole family. On Ahpal Financial Services one KFintech holdings
  //       file whose PAN column was not read moved 5,272 folios off the PAN
  //       clients its master had put them on, onto 1,599 email-keyed
  //       "clients" — Rs 197.90 Cr on the wrong records, the real clients at
  //       Rs 0. Such a folio stays with its holder (merges followed) unless
  //       that holder is itself a no-PAN placeholder; the row still refreshes
  //       its valuation. A no-PAN key left with no folio of its own is not
  //       created at all.
  const keptOwner = new Map<string, string>(); // "amc::folio" → current holder
  {
    const noPanFolios = records.filter((_, i) => recordKeys[i] && noPanKeys.has(recordKeys[i]!));
    const numbers = [...new Set(noPanFolios.map((r) => r.folioNumber))];
    const held: Array<{ amc_code: string | null; folio_number: string; investor_id: string }> = [];
    for (const part of chunk(numbers, 1000)) {
      if (!part.length) continue;
      const rows = await tx.execute(sql`
        SELECT amc_code, folio_number, investor_id FROM folios
         WHERE tenant_id = ${tenantId}::uuid AND investor_id IS NOT NULL
           AND folio_number IN (${sql.join(part.map((p) => sql`${p}`), sql`, `)})
      `);
      held.push(...(rows.rows as typeof held));
    }
    if (held.length) {
      const live = await followMerges(tx, tenantId, held.map((h) => String(h.investor_id)));
      const holderIds = [...new Set(held.map((h) => live.get(String(h.investor_id)) ?? String(h.investor_id)))];
      const placeholder = new Set<string>();
      for (const part of chunk(holderIds, 1000)) {
        const rows = await tx.execute(sql`
          SELECT id FROM investors
           WHERE tenant_id = ${tenantId}::uuid AND pan IS NULL AND rta_nopan_key LIKE 'NOPAN:%'
             AND id IN (${sql.join(part.map((id) => sql`${id}::uuid`), sql`, `)})
        `);
        for (const r of rows.rows as { id: string }[]) placeholder.add(String(r.id));
      }
      for (const h of held) {
        const holder = live.get(String(h.investor_id)) ?? String(h.investor_id);
        if (placeholder.has(holder)) continue;
        keptOwner.set(`${(h.amc_code ?? "").trim()}::${h.folio_number}`, holder);
      }
    }
  }
  const keptFor = (r: RtaFolioRecord) => keptOwner.get(`${r.amcCode}::${r.folioNumber}`) ?? keptOwner.get(`::${r.folioNumber}`);
  // No-PAN keys every one of whose folios stays with its holder.
  const keyNeeded = new Set<string>();
  records.forEach((r, i) => {
    const k = recordKeys[i];
    if (k && noPanKeys.has(k) && !keptFor(r)) keyNeeded.add(k);
  });
  const skipNoPan = new Set(noPanList.filter((k) => !keyNeeded.has(k)));

  const folioRecords = records.filter((_, i) => !!recordKeys[i]);
  const folioKeys = folioRecords.map((r) => `${r.amcCode}::${r.folioNumber}`);
  const allFolioNumbers = [...new Set(folioRecords.map((r) => r.folioNumber))];
  const existingFolios = new Set<string>();
  for (const part of chunk(allFolioNumbers, 1000)) {
    if (!part.length) continue;
    const rows = await tx.execute(
      sql`SELECT amc_code, folio_number FROM folios WHERE tenant_id = ${tenantId}::uuid AND folio_number IN (${sql.join(part.map((p) => sql`${p}`), sql`, `)})`
    );
    for (const row of rows.rows as { amc_code: string; folio_number: string }[]) {
      existingFolios.add(`${row.amc_code}::${row.folio_number}`);
    }
  }

  // AMC breakdown (for the summary UI).
  const amcCount = new Map<string, { name: string; folios: number }>();
  for (const r of records) {
    const e = amcCount.get(r.amcCode) ?? { name: r.amcName, folios: 0 };
    e.folios++;
    amcCount.set(r.amcCode, e);
  }
  const amcs = [...amcCount.entries()]
    .map(([code, v]) => ({ code, name: v.name, folios: v.folios }))
    .sort((a, b) => b.folios - a.folios);

  const investorsCreated =
    bizNew.length +
    panKeys.filter((p) => !existingPans.has(p)).length +
    noPanList.filter((k) => !existingNoPan.has(k) && !skipNoPan.has(k)).length;
  const investorsUpdated = pans.length - investorsCreated;
  const uniqueFolioKeys = [...new Set(folioKeys)];
  const foliosCreated = uniqueFolioKeys.filter((k) => !existingFolios.has(k)).length;
  const foliosUpdated = uniqueFolioKeys.length - foliosCreated;
  const schemes = records.reduce((n, r) => n + r.schemes.length, 0);

  const summary: RtaImportSummary = {
    dryRun,
    rta,
    reportType: opts.reportType ?? "",
    investors: {
      total: pans.length,
      created: investorsCreated,
      updated: investorsUpdated,
      minors: minorsCount,
      matchedByName: panRes.adopted + noPanRes.adopted,
    },
    folios: { total: uniqueFolioKeys.length, created: foliosCreated, updated: foliosUpdated, skippedNoPan },
    schemes,
    aum: kind !== "master" ? records.reduce((n, r) => n + (r.aum ?? 0), 0) : undefined,
    amcs,
  };

  if (dryRun) return summary;

  // ── 2b. Plan client-count gate. A bulk RTA master import was the one path that
  //       could add net-new clients past the plan's `maxInvestors` cap (the
  //       single-create + lead-convert paths enforce it; this didn't). Reject
  //       cleanly BEFORE any write so folio/family linkage is never half-built.
  //       `quotaCap` is passed by the caller from the tenant licence.
  if (opts.quotaCap && opts.quotaCap < 1e9 && investorsCreated > 0) {
    const countRow = (await tx.execute(
      sql`SELECT count(*)::int c FROM investors WHERE tenant_id = ${tenantId}::uuid AND status <> 'closed'`
    )).rows[0] as { c?: number } | undefined;
    const current = Number(countRow?.c ?? 0);
    if (current + investorsCreated > opts.quotaCap) {
      const room = Math.max(0, opts.quotaCap - current);
      throw Object.assign(
        new Error(`This RTA import would add ${investorsCreated} new client(s), but your plan (${opts.quotaCap} clients, ${current} in use) has ${room} remaining. Upgrade your plan or split the file.`),
        { status: 402 }
      );
    }
  }

  // ── 3. Upsert investors. The master feed fills KYC/contact/nominee/bank; the
  //       holdings feed only refreshes contact + address (never KYC/nominee/bank
  //       /category), so a holdings import can't degrade master data. ──────────
  const masterInvestorSet = {
    nameAsPerPan: sql`excluded.name_as_per_pan`,
    dob: sql`coalesce(${investors.dob}, excluded.dob)`,
    email: sql`coalesce(nullif(excluded.email, ''), ${investors.email})`,
    phone: sql`coalesce(nullif(excluded.phone, ''), ${investors.phone})`,
    whatsappPhone: sql`coalesce(nullif(excluded.whatsapp_phone, ''), ${investors.whatsappPhone})`,
    occupation: sql`coalesce(nullif(excluded.occupation, ''), ${investors.occupation})`,
    address: sql`case when excluded.address is not null then excluded.address else ${investors.address} end`,
    investorCategory: sql`excluded.investor_category`,
    residencyStatus: sql`coalesce(excluded.residency_status, ${investors.residencyStatus})`,
    isMinor: sql`excluded.is_minor`,
    // Only upgrade KYC to verified — never downgrade an existing status.
    kycStatus: sql`case when excluded.kyc_status = 'verified' then 'verified' else ${investors.kycStatus} end`,
    ckycNumber: sql`coalesce(nullif(excluded.ckyc_number, ''), ${investors.ckycNumber})`,
    nomineeName: sql`coalesce(nullif(excluded.nominee_name, ''), ${investors.nomineeName})`,
    nomineeRelation: sql`coalesce(nullif(excluded.nominee_relation, ''), ${investors.nomineeRelation})`,
    nomineeDob: sql`coalesce(${investors.nomineeDob}, excluded.nominee_dob)`,
    nominees: sql`case when jsonb_array_length(excluded.nominees) > 0 then excluded.nominees else ${investors.nominees} end`,
    bankName: sql`coalesce(nullif(excluded.bank_name, ''), ${investors.bankName})`,
    bankAccountNumberMasked: sql`coalesce(nullif(excluded.bank_account_masked, ''), ${investors.bankAccountNumberMasked})`,
    bankIfsc: sql`coalesce(nullif(excluded.bank_ifsc, ''), ${investors.bankIfsc})`,
    bankAccounts: sql`case when jsonb_array_length(excluded.bank_accounts) > 0 then excluded.bank_accounts else ${investors.bankAccounts} end`,
    updatedAt: sql`now()`,
  };
  const holdingsInvestorSet = {
    nameAsPerPan: sql`coalesce(nullif(excluded.name_as_per_pan, ''), ${investors.nameAsPerPan})`,
    email: sql`coalesce(nullif(excluded.email, ''), ${investors.email})`,
    phone: sql`coalesce(nullif(excluded.phone, ''), ${investors.phone})`,
    whatsappPhone: sql`coalesce(nullif(excluded.whatsapp_phone, ''), ${investors.whatsappPhone})`,
    address: sql`case when excluded.address is not null then excluded.address else ${investors.address} end`,
    updatedAt: sql`now()`,
  };
  const investorSet = kind === "holdings" ? holdingsInvestorSet : masterInvestorSet;

  // The banks already on each profile the upsert below will update (its own
  // conflict target), so they are kept beside the file's.
  const onRecord = new Map<string, RtaBank[]>();
  if (keepBanks) {
    for (const part of chunk(panKeys.filter((k) => clientByKey.get(k)!.banks.some((b) => b.bankName)), 1000)) {
      if (!part.length) continue;
      const rows = await tx
        .select({ pan: investors.pan, accounts: investors.bankAccounts, bankName: investors.bankName, accountMasked: investors.bankAccountNumberMasked, ifsc: investors.bankIfsc })
        .from(investors)
        .where(and(eq(investors.tenantId, tenantId), eq(investors.dedupPan, true), inArray(investors.pan, part)));
      for (const r of rows) {
        const listed = Array.isArray(r.accounts) ? r.accounts : [];
        const single = r.bankName ? [{ bankName: r.bankName, accountMasked: r.accountMasked ?? undefined, ifsc: r.ifsc ?? undefined }] : [];
        onRecord.set(r.pan!, listed.length ? listed : single);
      }
    }
  }

  if (keepBanks && bizIds.size) {
    for (const [key, id] of bizIds) {
      const [r] = await tx
        .select({ accounts: investors.bankAccounts })
        .from(investors)
        .where(and(eq(investors.tenantId, tenantId), eq(investors.id, id)));
      if (Array.isArray(r?.accounts)) onRecord.set(key, r.accounts);
    }
  }

  const buildInvValues = (key: string) => {
    const entry = clientByKey.get(key)!;
    const inv = entry.inv;
    const firstNominee = entry.nominees[0];
    // With no bank in the file the list stays empty, which leaves the profile's alone.
    const all = keepBanks && entry.banks.some((b) => b.bankName) ? mergeBanks(entry.banks, onRecord.get(key) ?? []) : null;
    const main = all ? all[0] : entry.bank;
    return {
      tenantId,
      pan: key, // real PAN for adults; synthetic "MINOR:" id for minors
      name: inv.name || key,
      nameAsPerPan: inv.nameAsPerPan ?? inv.name ?? null,
      dob: inv.dob ?? null,
      email: inv.email ?? null,
      phone: inv.mobile ?? null,
      whatsappPhone: inv.mobile ?? null,
      occupation: inv.occupation ?? null,
      address: inv.address ?? null,
      investorCategory: inv.category,
      residencyStatus: inv.residency ?? null,
      isMinor: entry.isMinor,
      kycStatus: inv.kycVerified ? ("verified" as const) : ("pending" as const),
      ckycNumber: inv.ckycNumber ?? null,
      nomineeName: firstNominee?.name ?? null,
      nomineeRelation: firstNominee?.relation ?? null,
      nomineeDob: firstNominee?.dob ?? null,
      nominees: entry.nominees.map((n) => ({ name: n.name, relation: n.relation, dob: n.dob ?? undefined, sharePct: n.sharePct })),
      bankName: main.bankName ?? null,
      bankAccountNumberMasked: main.accountMasked ?? null,
      bankIfsc: main.ifsc ?? null,
      bankAccounts: (all ?? (entry.bank.bankName ? [entry.bank] : [])).map((b) => ({ bankName: b.bankName ?? "", accountMasked: b.accountMasked, ifsc: b.ifsc, accountType: b.accountType })),
      rmId: opts.assignRmId ?? null,
    };
  };

  let clientsDone = 0;
  for (const part of chunk(panKeys.filter((k) => !panRes.mappedOnly.has(k)), 400)) {
    if (!part.length) continue;
    await tx
      .insert(investors)
      .values(part.map(buildInvValues))
      .onConflictDoUpdate({
        target: [investors.tenantId, investors.pan],
        // Match the PARTIAL unique index (migration 0137). RTA rows leave
        // dedup_pan at its `true` default, so they remain PAN-deduped.
        targetWhere: sql`dedup_pan AND pan IS NOT NULL`,
        set: investorSet,
      });
    clientsDone += part.length;
    opts.onProgress?.("clients", clientsDone, pans.length);
  }
  // PAN-less clients: pan stays NULL (we never fabricate a PAN), deduped on
  // rta_nopan_key (migration 0151). Raw SQL so the Drizzle schema needn't carry
  // the column. Re-importing the same file updates in place (idempotent).
  for (const part of chunk(noPanList.filter((k) => !noPanRes.mappedOnly.has(k) && !skipNoPan.has(k)), 200)) {
    if (!part.length) continue;
    const rowsSql = part.map((key) => {
      const entry = clientByKey.get(key)!;
      const inv = entry.inv;
      // Only safe scalar columns (text / bool / uuid) — never the jsonb address,
      // so a raw insert can't fail-and-roll-back the whole import.
      return sql`(${tenantId}::uuid, ${key}, ${inv.name || "Unnamed (no PAN)"}, ${inv.email ?? null}, ${inv.mobile ?? null}, ${inv.mobile ?? null}, ${inv.occupation ?? null}, ${inv.category ?? "individual"}, ${inv.residency ?? null}, ${entry.isMinor}, ${inv.kycVerified ? "verified" : "pending"}, ${opts.assignRmId ?? null}::uuid)`;
    });
    // Isolated in a SAVEPOINT: if this PAN-less batch ever fails, roll back JUST
    // it and continue — the PAN clients + folios still import (those folios just
    // skip). A no-PAN edge case must NEVER sink the whole master import.
    try {
      await tx.execute(sql`SAVEPOINT nopan_sp`);
      await tx.execute(sql`
        INSERT INTO investors (tenant_id, rta_nopan_key, name, email, phone, whatsapp_phone, occupation, investor_category, residency_status, is_minor, kyc_status, rm_id)
        VALUES ${sql.join(rowsSql, sql`, `)}
        ON CONFLICT (tenant_id, rta_nopan_key) WHERE rta_nopan_key IS NOT NULL
        DO UPDATE SET
          name = EXCLUDED.name,
          email = COALESCE(NULLIF(EXCLUDED.email, ''), investors.email),
          phone = COALESCE(NULLIF(EXCLUDED.phone, ''), investors.phone),
          whatsapp_phone = COALESCE(NULLIF(EXCLUDED.whatsapp_phone, ''), investors.whatsapp_phone),
          occupation = COALESCE(NULLIF(EXCLUDED.occupation, ''), investors.occupation),
          updated_at = now()
      `);
      await tx.execute(sql`RELEASE SAVEPOINT nopan_sp`);
    } catch (e) {
      await tx.execute(sql`ROLLBACK TO SAVEPOINT nopan_sp`).catch(() => {});
      console.error("[rta-import] PAN-less batch skipped:", (e as any)?.message ?? e);
    }
    clientsDone += part.length;
    opts.onProgress?.("clients", clientsDone, pans.length);
  }

  // ── 3a. The sole proprietorships' own records: the real PAN, outside the one
  //        PAN slot, so the owner's record keeps it.
  if (bizKeys.length) {
    const ownerPans = bizKeys.map((k) => k.slice(BIZ.length));
    const ownerIds = await resolvePanClients(tx, tenantId, ownerPans, { write: false });
    const owners = new Map<string, { id: string; rm_id: string | null; branch_id: string | null; name: string }>();
    for (const part of chunk([...ownerIds.ids.values()], 500)) {
      const rows = await tx.execute(sql`
        SELECT id, rm_id, branch_id, name FROM investors
         WHERE tenant_id = ${tenantId}::uuid AND id IN (${sql.join(part.map((id) => sql`${id}::uuid`), sql`, `)})
      `);
      for (const o of rows.rows as { id: string; rm_id: string | null; branch_id: string | null; name: string }[]) owners.set(String(o.id), o);
    }
    const ownerOf = (key: string) => owners.get(ownerIds.ids.get(key.slice(BIZ.length)) ?? "");
    for (const part of chunk(bizKeys, 400)) {
      await tx
        .insert(investors)
        .values(part.map((key) => {
          const id = bizIds.get(key) ?? randomUUID();
          bizIds.set(key, id);
          const values = buildInvValues(key);
          return {
            ...values,
            id,
            pan: key.slice(BIZ.length),
            dedupPan: false,
            investorCategory: BUSINESS_TYPE,
            rmId: ownerOf(key)?.rm_id ?? values.rmId,
            branchId: ownerOf(key)?.branch_id ?? null,
          };
        }))
        .onConflictDoUpdate({ target: investors.id, set: investorSet });
      clientsDone += part.length;
      opts.onProgress?.("clients", clientsDone, pans.length);
    }
    // An owner's record that was named after the business takes the owner's own name.
    for (const key of bizKeys) {
      const pan = key.slice(BIZ.length);
      const owner = ownerOf(key);
      const mine = clientByKey.get(pan)?.inv.name;
      const business = nameMatchKey(clientByKey.get(key)!.inv.name);
      if (!owner || !mine || !business || nameMatchKey(owner.name) !== business || nameMatchKey(mine) === business) continue;
      await tx.execute(sql`UPDATE investors SET name = ${mine}, updated_at = now() WHERE tenant_id = ${tenantId}::uuid AND id = ${owner.id}::uuid`);
    }
  }

  // ── 4. Resolve client key → investor id, then upsert folios ────────────────
  //       Keys resolved in step 2 keep that answer; a key created just now is
  //       read back from its slot (the PAN-unique row, or its no-PAN key) with
  //       merges followed, so a folio never lands on a retired record.
  const keyToId = new Map<string, string>([...panRes.ids, ...noPanRes.ids, ...bizIds]);
  const slotIds = new Map<string, string>();
  for (const part of chunk(panKeys.filter((k) => !keyToId.has(k)), 1000)) {
    if (!part.length) continue;
    const rows = await tx.execute(
      sql`SELECT id, pan FROM investors WHERE tenant_id = ${tenantId}::uuid AND dedup_pan AND pan IN (${sql.join(part.map((p) => sql`${p}`), sql`, `)})`
    );
    for (const row of rows.rows as { id: string; pan: string }[]) slotIds.set(row.pan, String(row.id));
  }
  for (const part of chunk(noPanList.filter((k) => !keyToId.has(k)), 1000)) {
    if (!part.length) continue;
    const rows = await tx.execute(
      sql`SELECT id, rta_nopan_key FROM investors WHERE tenant_id = ${tenantId}::uuid AND rta_nopan_key IN (${sql.join(part.map((p) => sql`${p}`), sql`, `)})`
    );
    for (const row of rows.rows as { id: string; rta_nopan_key: string }[]) slotIds.set(row.rta_nopan_key, String(row.id));
  }
  const live = await followMerges(tx, tenantId, [...slotIds.values()]);
  for (const [key, id] of slotIds) keyToId.set(key, live.get(id) ?? id);

  // Dedupe folios by (amcCode, folioNumber); merge schemes. Carry the client key
  // so a minor's folio attaches to the MINOR, not the guardian.
  const folioByKey = new Map<string, { r: RtaFolioRecord; clientKey: string }>();
  for (let i = 0; i < records.length; i++) {
    const clientKey = recordKeys[i];
    if (!clientKey) continue;
    const r = records[i];
    const fk = `${r.amcCode}::${r.folioNumber}`;
    const existing = folioByKey.get(fk);
    if (!existing) folioByKey.set(fk, { r: { ...r, schemes: [...r.schemes] }, clientKey });
    // Keyed on (scheme, ARN) — see the mergedSchemes note below. Two records for
    // one folio can legitimately carry the same scheme under different broker
    // codes, and dropping the second as a duplicate loses that ARN's units.
    else for (const s of r.schemes)
      if (!existing.r.schemes.some((x) => x.schemeCode === s.schemeCode && x.arn === s.arn)) existing.r.schemes.push(s);
  }

  const folioValues = [...folioByKey.values()]
    .map(({ r, clientKey }) => {
      const investorId = (noPanKeys.has(clientKey) ? keptFor(r) : undefined) ?? keyToId.get(clientKey);
      if (!investorId) return null;
      return {
        tenantId,
        investorId,
        folioNumber: r.folioNumber,
        amcCode: r.amcCode,
        amcName: r.amcName || r.amcCode,
        rta: r.rta,
        schemes: r.schemes,
        ...(r.aum != null ? { aum: String(r.aum) } : {}),
      };
    })
    .filter(Boolean) as Array<{ tenantId: string; investorId: string; folioNumber: string; amcCode: string; amcName: string; rta: "kfintech" | "cams"; schemes: RtaFolioRecord["schemes"]; aum?: string }>;

  // Holdings is authoritative for valuations; the master must NOT wipe schemes a
  // prior holdings import wrote (only set them when the folio has none yet).
  //
  // A holdings file MERGES its legs in — it must never replace the array. These
  // reports are scoped per subscription, so one file routinely covers a SUBSET
  // of a folio's schemes. `schemes = excluded.schemes` deleted every scheme the
  // incoming file happened not to mention.
  //
  // On VSN Financial Services, two MFSD203 files auto-imported at 23:22 on
  // 3 Sep and did exactly that across 943 folios — one went from 27 legs to 2,
  // another 9 to 1 — wiping Rs 83.64 Cr of holdings from 1,184 folios. The AUM
  // statement path was fixed for this in an earlier commit; cas_holdings still
  // ran through here.
  //
  // Match an existing leg by scheme code OR by normalised scheme name: the rich
  // importer rewrites schemeCode to the AMFI code via resolveSchemeIdentity, so
  // the same holding legitimately appears under two different codes and a
  // code-only match would leave a duplicate behind.
  //
  // AND BY ARN. A firm holding several ARNs gets one mailback file per broker
  // code, and a client who bought the same scheme in the same folio through two
  // of them has their units SPLIT across the two files — complementary halves,
  // not restatements. Matching on scheme alone made the second file's slice
  // overwrite the first, so the folio kept whichever ARN imported last and the
  // rest of the holding vanished.
  //
  // Measured on VSN Financial Services: 731 holdings under-valued by Rs 32.93 Cr
  // against the registrars' own statements. One example — folio 18069442/27,
  // ICICI Large & Mid Cap: ARN-114688 holds 11,284.153 units and ARN-90577
  // holds 7,289.173, so the folio owns 18,573.326 units worth Rs 1.94 Cr. The
  // CRM stored Rs 76.05 lakh, the ARN-90577 slice on its own.
  //
  // A leg with a NULL arn matches ANY incoming arn on purpose: legs written
  // before this change carry no ARN, and treating them as a distinct slice
  // would ADD the incoming one alongside and double count. They are replaced
  // instead, so the register converges on correct slices as each ARN's file
  // re-imports, and never overstates on the way there.
  // A leg's normalised name, its units (null unless numeric), and its ARN with
  // the empty-broker-column values ("", "0", "NOT PROVIDED") read as none.
  const legName = (a: "keep" | "incoming") =>
    sql.raw(`lower(regexp_replace(COALESCE(${a}->>'schemeName', ''), '[^a-zA-Z0-9]+', '', 'g'))`);
  const legUnits = (a: "keep" | "incoming") =>
    sql.raw(`(CASE WHEN (${a}->>'units') ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (${a}->>'units')::numeric END)`);
  const legArn = (a: "keep" | "incoming") =>
    sql.raw(`NULLIF(NULLIF(NULLIF(upper(trim(COALESCE(${a}->>'arn', ''))), ''), '0'), 'NOT PROVIDED')`);
  const mergedSchemes = sql`(
    SELECT COALESCE(jsonb_agg(keep), '[]'::jsonb)
      FROM jsonb_array_elements(COALESCE(${foliosTable.schemes}, '[]'::jsonb)) AS keep
     WHERE NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(COALESCE(excluded.schemes, '[]'::jsonb)) AS incoming
        WHERE (
                (incoming->>'schemeCode') = (keep->>'schemeCode')
             -- Two BLANK names are not one scheme: '' = '' let one nameless
             -- leg replace every nameless leg of the folio.
             OR (${legName("incoming")} <> '' AND ${legName("incoming")} = ${legName("keep")})
             -- The CAMS AUM statement names a holding by the registrar's code
             -- ("D157") and no scheme name, the master by AMFI code and name,
             -- so neither key matched and the folio kept both — 158 legs, Rs
             -- 8.19 Cr, on Nimesh C Shah (8 Oct 2026). The same units in one
             -- folio are one holding when a side has no name (unless two real
             -- ARNs differ: a split) or exactly one side has no real ARN. Two
             -- named legs under real ARNs are never matched on units — a split,
             -- or two options of one scheme.
             OR (${legUnits("incoming")} > 0.001
                 AND abs(${legUnits("incoming")} - ${legUnits("keep")}) <= 0.001
                 AND CASE WHEN ${legName("incoming")} = '' OR ${legName("keep")} = ''
                          THEN NOT (${legArn("incoming")} IS NOT NULL AND ${legArn("keep")} IS NOT NULL
                                    AND ${legArn("incoming")} <> ${legArn("keep")})
                          ELSE (${legArn("incoming")} IS NULL) <> (${legArn("keep")} IS NULL) END)
              )
          -- A MISSING arn is a WILDCARD ON BOTH SIDES, and both directions
          -- matter:
          --   stored none, incoming one -> a leg written before per-ARN
          --      slicing; replace it, do not add a second copy.
          --   stored one, incoming none -> a report whose layout carries no
          --      broker column (some CAMS WBR9 and KFintech MFSD310/311
          --      variants). Replace too: a restatement, not a new slice.
          --   both present and different -> genuinely two ARNs' halves of one
          --      holding; keep both. That is the point of slicing.
          --
          -- Handling only the first direction was a real bug. Between 5 and
          -- 7 Sep, master and MFSD310 imports with no broker column appended
          -- arn-less copies beside the ARN'd legs they restated: 721
          -- folio+scheme pairs stored twice, the book Rs 37.27 Cr too high.
          --   folio 1000012686 Y1035 99,995 units ARN-114688 Rs 18,24,708.76
          --   folio 1000012686 Y1035 99,995 units (no arn)   Rs 18,22,008.90
          --
          -- Collapsing a split onto one arn-less leg loses which ARN earns on
          -- it until the next ARN'd statement restores it. That is the right
          -- way to be wrong: an understated split is recoverable, a double
          -- count looks correct.
          AND (
                ${legArn("keep")} IS NULL
             OR ${legArn("incoming")} IS NULL
             OR ${legArn("keep")} = ${legArn("incoming")}
              )
     )
  ) || COALESCE(excluded.schemes, '[]'::jsonb)`;

  const keepRealAmcName = sql`CASE WHEN excluded.amc_name = excluded.amc_code
                                    THEN COALESCE(NULLIF(trim(${foliosTable.amcName}), ''), excluded.amc_name)
                                    ELSE excluded.amc_name END`;
  const folioSet =
    kind !== "master"
      ? {
          investorId: sql`excluded.investor_id`,
          // A file with no scheme names (CAMS R9C) sends the AMC CODE as the name;
          // never let that placeholder overwrite a real fund-house name.
          amcName: keepRealAmcName,
          rta: sql`excluded.rta`,
          schemes: mergedSchemes,
          // Re-total from the MERGED array — `excluded.aum` only covers the legs
          // in this file, so keeping it would under-report every folio the file
          // only partly covers.
          aum: sql`(
            SELECT COALESCE(SUM((leg->>'value')::numeric), 0)
              FROM jsonb_array_elements(${mergedSchemes}) AS leg
             WHERE (leg->>'value') ~ '^-?[0-9.]+$'
          )`,
          updatedAt: sql`now()`,
        }
      : {
          investorId: sql`excluded.investor_id`,
          // A file with no scheme names (CAMS R9C) sends the AMC CODE as the name;
          // never let that placeholder overwrite a real fund-house name.
          amcName: keepRealAmcName,
          rta: sql`excluded.rta`,
          schemes: sql`case when jsonb_array_length(coalesce(${foliosTable.schemes}, '[]'::jsonb)) = 0 then excluded.schemes else ${foliosTable.schemes} end`,
          updatedAt: sql`now()`,
        };

  // Who holds these folios before the upsert re-points them — a client that
  // loses folios is settled afterwards (lib/rta/former-owners.ts).
  const formerOwners = await ownersOfFolios(tx, tenantId, folioValues.map((v) => v.folioNumber));

  // Adopt any folio this tenant already holds under a BLANK amc_code before the
  // upsert runs.
  //
  // A CAMS monthly AUM statement (WBR22) carries a per-scheme product code, not
  // a folio-level AMC, so processAumStatement creates the folio with amc_code ''
  // and leaves a later master to fill it in. Nothing ever did: the conflict
  // target below is (tenant, amc_code, folio_number), so ('', '123/45') and
  // ('P', '123/45') are different keys and the master INSERTED A SECOND ROW —
  // same folio, same money, twice, under two different clients.
  //
  // Measured on Ahpal Financial Services: 9,188 folios duplicated exactly this
  // way, Rs 493.62 Cr double-counted, and 3,525 extra PAN-less clients, because
  // the AUM statement was uploaded four minutes before the folio master.
  //
  // Claiming the blank row here turns that second INSERT into the UPDATE it was
  // always meant to be. The NOT EXISTS guard skips the claim when a properly
  // coded row for the same folio already exists, so the update can never trip
  // the unique index.
  for (const part of chunk(folioValues, 400)) {
    await tx.execute(sql`
      UPDATE folios f
         SET amc_code = v.amc_code,
             amc_name = COALESCE(NULLIF(trim(f.amc_name), ''), v.amc_name),
             updated_at = now()
        FROM (VALUES ${sql.join(
          part.map((p) => sql`(${p.folioNumber}, ${p.amcCode}, ${p.amcName})`),
          sql`, `
        )}) AS v(folio_number, amc_code, amc_name)
       WHERE f.tenant_id = ${tenantId}::uuid
         AND f.folio_number = v.folio_number
         AND trim(COALESCE(f.amc_code, '')) = ''
         AND trim(COALESCE(v.amc_code, '')) <> ''
         AND NOT EXISTS (
           SELECT 1 FROM folios f2
            WHERE f2.tenant_id = f.tenant_id
              AND f2.folio_number = f.folio_number
              AND f2.amc_code = v.amc_code
         )
    `);
  }

  let foliosDone = 0;
  for (const part of chunk(folioValues, 400)) {
    await tx
      .insert(foliosTable)
      .values(part)
      .onConflictDoUpdate({
        target: [foliosTable.tenantId, foliosTable.amcCode, foliosTable.folioNumber],
        set: folioSet,
      });
    foliosDone += part.length;
    opts.onProgress?.("folios", foliosDone, folioValues.length);
  }

  // ── 5. Holdings/full feeds refresh the cached investor AUM + last-txn-at ────
  if (kind !== "master") {
    const ids = [...new Set([...keyToId.values(), ...keptOwner.values()])];
    for (const part of chunk(ids, 1000)) {
      if (!part.length) continue;
      await tx.execute(sql`
        UPDATE investors i SET aum = COALESCE(sub.total, 0), updated_at = now()
        FROM (
          SELECT investor_id, SUM(aum) AS total FROM folios
          WHERE tenant_id = ${tenantId}::uuid AND investor_id IN (${sql.join(part.map((p) => sql`${p}::uuid`), sql`, `)})
          GROUP BY investor_id
        ) sub
        WHERE i.id = sub.investor_id AND i.tenant_id = ${tenantId}::uuid
      `);
    }
    const txnByKey = new Map<string, string>();
    for (let i = 0; i < records.length; i++) {
      const key = recordKeys[i];
      const r = records[i];
      if (key && r.lastTransactionAt) {
        const cur = txnByKey.get(key);
        if (!cur || r.lastTransactionAt > cur) txnByKey.set(key, r.lastTransactionAt);
      }
    }
    const txnPairs = [...txnByKey.entries()]
      .map(([key, txn]) => ({ id: keyToId.get(key), txn }))
      .filter((x): x is { id: string; txn: string } => !!x.id);
    for (const part of chunk(txnPairs, 500)) {
      if (!part.length) continue;
      const idsArr = part.map((x) => x.id);
      const txnsArr = part.map((x) => x.txn);
      await tx.execute(sql`
        UPDATE investors i SET last_transaction_at = GREATEST(i.last_transaction_at, v.txn::timestamptz), updated_at = now()
        FROM (SELECT unnest(${pgArray(idsArr, "uuid")}) AS id, unnest(${pgArray(txnsArr, "date")}) AS txn) v
        WHERE i.id = v.id AND i.tenant_id = ${tenantId}::uuid
      `);
    }
  }

  // ── 5b. Settle the clients this import took folios from: a placeholder left
  //        empty is merged into the client who took them, anyone else is
  //        revalued — never left holding AUM for money that moved. ───────────
  await releaseFormerOwners(tx, tenantId, formerOwners);
  // A SIP or transaction filed with no folio row follows its folio NUMBER to the business's record.
  if (bizIds.size) {
    const owners = bizKeys.map((k) => keyToId.get(k.slice(BIZ.length))).filter((id): id is string => !!id);
    await moveFoliolessHistory(tx, tenantId, [...bizIds.values()], [...formerOwners.keys(), ...owners]);
  }

  // ── 6. Link each minor to its guardian + group them into one family. ───────
  if (minorGuardianPan.size > 0) {
    // A key that resolved to a record keyed otherwise (merged on purpose: the
    // major's own record, or the child's other guardian) says nothing about it —
    // never mark that client a minor again or change its guardian.
    const linkPairs = [...minorGuardianPan.entries()]
      .filter(([minorKey]) => !panRes.mappedOnly.has(minorKey) && !noPanRes.mappedOnly.has(minorKey))
      .map(([minorKey, gp]) => ({ minorId: keyToId.get(minorKey), guardianId: keyToId.get(gp) }))
      .filter((x): x is { minorId: string; guardianId: string } => !!x.minorId && !!x.guardianId);

    // (a) guardian_investor_id + is_minor on each minor.
    for (const part of chunk(linkPairs, 500)) {
      if (!part.length) continue;
      const mids = part.map((x) => x.minorId);
      const gids = part.map((x) => x.guardianId);
      await tx.execute(sql`
        UPDATE investors m SET guardian_investor_id = v.gid::uuid, is_minor = true, updated_at = now()
        FROM (SELECT unnest(${pgArray(mids, "uuid")}) AS mid, unnest(${pgArray(gids, "uuid")}) AS gid) v
        WHERE m.id = v.mid AND m.tenant_id = ${tenantId}::uuid
      `);
    }

    // A firm that keeps its families by hand switches this off (Aina Admin →
    // "Do not create families automatically", lib/families/auto.ts): the minors
    // are still linked to their guardian above, but no family is created and
    // nobody is placed into one. Nothing else in this import touches families.
    if (!(await autoFamiliesAllowed(tenantId))) return summary;

    // (b) One household family per guardian — reuse the guardian's existing
    //     family, or a family they already head (a prior import), else create one.
    const minorsByGuardian = new Map<string, string[]>();
    for (const { minorId, guardianId } of linkPairs) {
      const arr = minorsByGuardian.get(guardianId) ?? [];
      arr.push(minorId);
      minorsByGuardian.set(guardianId, arr);
    }
    const guardianIds = [...minorsByGuardian.keys()];
    const famByGuardian = new Map<string, string>();
    const gName = new Map<string, string>();
    const gRow = new Map<string, any>();
    const noFamily: string[] = [];
    for (const partIds of chunk(guardianIds, 1000)) {
      if (!partIds.length) continue;
      const rows = await tx.execute(
        sql`SELECT id, family_id, name, rm_id, branch_id, segment_tag, review_frequency, next_review_at
              FROM investors WHERE tenant_id = ${tenantId}::uuid AND id IN (${sql.join(partIds.map((p) => sql`${p}::uuid`), sql`, `)})`
      );
      for (const row of rows.rows as any[]) {
        const gid = String(row.id);
        gName.set(gid, row.name ?? "");
        gRow.set(gid, row);
        if (row.family_id) famByGuardian.set(gid, String(row.family_id));
        else noFamily.push(gid);
      }
    }
    for (const partIds of chunk(noFamily, 1000)) {
      if (!partIds.length) continue;
      const rows = await tx.execute(
        sql`SELECT id, primary_investor_id FROM families WHERE tenant_id = ${tenantId}::uuid AND primary_investor_id IN (${sql.join(partIds.map((p) => sql`${p}::uuid`), sql`, `)})`
      );
      for (const row of rows.rows as any[]) famByGuardian.set(String(row.primary_investor_id), String(row.id));
    }
    const toCreate = noFamily.filter((gid) => !famByGuardian.has(gid));
    // A family made here is made as every other create path makes one
    // (POST /api/families): the firm's name pattern, the next FAM-#### code,
    // and the RM, branch, category and review schedule of its head
    // (lib/families/from-head.ts) — not a bare row with no RM or cadence.
    const famSettings = toCreate.length ? await loadFamilySettings(tx, tenantId) : null;
    // nextFamilyCode takes the firm's code lock for this transaction; the
    // numbers after it are this import's to hand out in order.
    let codeNo = toCreate.length ? (familyCodeNumber(await nextFamilyCode(tx, tenantId)) ?? 1) : 0;
    for (const partIds of chunk(toCreate, 300)) {
      if (!partIds.length) continue;
      const names = partIds.map((gid) => (gName.get(gid) || "Family").trim() || "Family");
      const fams = partIds.map((gid, i) => {
        const g = gRow.get(gid) ?? {};
        const d = familyDetailsFromHead({
          head: {
            rmId: g.rm_id ?? null,
            branchId: g.branch_id ?? null,
            segmentTag: g.segment_tag ?? null,
            reviewFrequency: g.review_frequency ?? null,
            nextReviewAt: g.next_review_at ? new Date(g.next_review_at) : null,
          },
          explicit: {},
          // No person runs an import: with no RM on the head, the family has none either.
          creator: { userId: "", branchId: null },
          firmReviewFrequency: famSettings?.defaultReviewFrequency ?? null,
        });
        return {
          name: familyNameForHead(names[i], famSettings?.familyNamePattern) || `${names[i]} Family`,
          code: formatFamilyCode(codeNo++),
          rm: d.rmId || null,
          branch: d.branchId || null,
          category: d.familyCategory ?? null,
          freq: d.reviewFrequency ?? null,
          next: d.nextReviewAt ? d.nextReviewAt.toISOString() : null,
        };
      });
      const ins = await tx.execute(sql`
        INSERT INTO families (tenant_id, head_name, family_name, primary_investor_id, family_code, rm_id, branch_id,
                              family_category, review_frequency, next_review_at)
        SELECT ${tenantId}::uuid, v.nm, v.fname, v.gid::uuid, v.code, v.rm::uuid, v.branch::uuid,
               v.category, v.freq, v.next::timestamptz
        FROM (SELECT unnest(${pgArray(partIds, "uuid")}) AS gid, unnest(${pgArray(names, "text")}) AS nm,
                     unnest(${pgArray(fams.map((f) => f.name), "text")}) AS fname,
                     unnest(${pgArray(fams.map((f) => f.code), "text")}) AS code,
                     unnest(${pgArray(fams.map((f) => f.rm), "text")}) AS rm,
                     unnest(${pgArray(fams.map((f) => f.branch), "text")}) AS branch,
                     unnest(${pgArray(fams.map((f) => f.category), "text")}) AS category,
                     unnest(${pgArray(fams.map((f) => f.freq), "text")}) AS freq,
                     unnest(${pgArray(fams.map((f) => f.next), "text")}) AS next) v
        RETURNING id, primary_investor_id
      `);
      for (const row of ins.rows as any[]) famByGuardian.set(String(row.primary_investor_id), String(row.id));
    }
    // Place the guardian in their family (only if they aren't already in one).
    const gPairs = [...famByGuardian.entries()].filter(([gid]) => minorsByGuardian.has(gid));
    for (const part of chunk(gPairs, 500)) {
      if (!part.length) continue;
      const gids = part.map(([gid]) => gid);
      const fids = part.map(([, fid]) => fid);
      await tx.execute(sql`
        UPDATE investors g SET family_id = v.fid::uuid, family_role = 'self', updated_at = now()
        FROM (SELECT unnest(${pgArray(gids, "uuid")}) AS gid, unnest(${pgArray(fids, "uuid")}) AS fid) v
        WHERE g.id = v.gid AND g.tenant_id = ${tenantId}::uuid AND g.family_id IS NULL
      `);
    }
    // Place each minor in their guardian's family.
    const mPairs: { mid: string; fid: string }[] = [];
    for (const [gid, minorIds] of minorsByGuardian) {
      const fid = famByGuardian.get(gid);
      if (!fid) continue;
      for (const mid of minorIds) mPairs.push({ mid, fid });
    }
    const placedByFamily = new Map<string, string[]>();
    for (const part of chunk(mPairs, 500)) {
      if (!part.length) continue;
      const mids = part.map((x) => x.mid);
      const fids = part.map((x) => x.fid);
      // Only minors NEWLY placed are returned (prev reads the rows as they were
      // before this statement): one already in the family keeps the RM and
      // details a person may have changed — the head's RM is a default.
      const placed = await tx.execute(sql`
        WITH prev AS (
          SELECT id, family_id AS old_family FROM investors
           WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${pgArray(mids, "uuid")})
        ), upd AS (
          UPDATE investors m SET family_id = v.fid::uuid, family_role = coalesce(m.family_role, 'minor'), updated_at = now()
          FROM (SELECT unnest(${pgArray(mids, "uuid")}) AS mid, unnest(${pgArray(fids, "uuid")}) AS fid) v
          WHERE m.id = v.mid AND m.tenant_id = ${tenantId}::uuid
            -- never pull a minor out of a family an RM already put them in
            AND (m.family_id IS NULL OR m.family_id = v.fid::uuid)
          RETURNING m.id, m.family_id
        )
        SELECT upd.id, upd.family_id FROM upd JOIN prev ON prev.id = upd.id WHERE prev.old_family IS NULL
      `);
      for (const r of placed.rows as Array<{ id: string; family_id: string }>) {
        const arr = placedByFamily.get(String(r.family_id)) ?? [];
        arr.push(String(r.id));
        placedByFamily.set(String(r.family_id), arr);
      }
    }
    // A minor placed in the guardian's family takes what a member takes when
    // mapped into a family: the head's RM (lib/families/head-rm.ts) and the
    // head's address and the family's review frequency
    // (lib/families/shared-details.ts). Once per family; the head is skipped
    // by both helpers.
    for (const [familyId, ids] of placedByFamily) {
      await applyHeadRmToMembers(tx, { tenantId, familyId, onlyInvestorIds: ids, actorUserId: null, reason: "mapped_to_family" });
      await applyFamilySharedDetails(tx, { tenantId, familyId, onlyInvestorIds: ids, actorUserId: null, reason: "mapped_to_family" });
    }
  }

  return summary;
}
