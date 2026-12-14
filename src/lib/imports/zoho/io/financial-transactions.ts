/**
 * Zoho's Financial Transactions, read back out of the task notes they were
 * imported into on 20–24 Nov 2026 ("Transaction (Zoho) — SIP · <scheme> ·
 * ₹5,000 · Monthly · Folio 123 · Trxn date 2026-10-20 [Zoho note 6899…]"), so
 * they can be booked as Business entries. Pure; scripts/io-zoho-transactions.ts
 * writes them.
 */
import type { LineInputT } from "@/lib/business/entry-input";

const TYPES: Record<string, LineInputT["txnType"]> = {
  Purchase: "lumpsum", Lumpsum: "lumpsum", SIP: "sip", "SIP Stop": "sip_stop", STP: "stp", SWP: "swp", Switch: "switch", Redemption: "redemption",
};
const FREQ: Record<string, LineInputT["frequency"]> = { Weekly: "weekly", Monthly: "monthly", Quarterly: "quarterly", "Half-yearly": "half_yearly", Yearly: "yearly" };

export type ZohoTxn = {
  zohoId: string; type: LineInputT["txnType"]; scheme: string; fromScheme: string | null; amount: number;
  frequency: LineInputT["frequency"]; folio: string | null; date: string;
};

/** Rows with a type, scheme, amount and date; the rest are counted, not guessed. */
export function parseZohoTransactions(notes: string): { rows: ZohoTxn[]; incomplete: number } {
  const rows: ZohoTxn[] = [];
  let incomplete = 0;
  for (const line of notes.split(/\r?\n/)) {
    const at = line.indexOf("Transaction (Zoho)");
    if (at < 0) continue;
    const zohoId = /\[Zoho note (\d+)\]/.exec(line)?.[1];
    const body = line.slice(at + "Transaction (Zoho)".length).replace(/^\s*[—-]\s*/, "").replace(/\s*\[Zoho note \d+\].*$/, "");
    const parts = body.split(" · ").map((p) => p.trim()).filter(Boolean);
    const type = TYPES[parts[0]];
    const money = parts.findIndex((p) => /^₹[\d,.]+$/.test(p));
    const date = /Trxn date (\d{4}-\d{2}-\d{2})/.exec(body)?.[1];
    const amount = money > 0 ? Number(parts[money].replace(/[₹,]/g, "")) : 0;
    const named = money > 1 ? parts.slice(1, money).join(" · ") : "";
    if (!zohoId || !type || !named || !(amount > 0) || !date) { incomplete++; continue; }
    const [from, to] = named.includes(" → ") ? named.split(" → ", 2) : [null, named];
    const freq = parts.slice(money + 1).map((p) => FREQ[p.split(" from ")[0].split(" ×")[0].trim()]).find(Boolean) ?? null;
    const folio = parts.find((p) => /^Folio /.test(p))?.slice(6).trim() ?? null;
    rows.push({
      zohoId, type, scheme: (to ?? named).trim(), fromScheme: from?.trim() ?? null, amount, date,
      frequency: freq ?? (type === "sip" || type === "sip_stop" ? "monthly" : null),
      folio: folio && !/fresh|new/i.test(folio) ? folio.slice(0, 60) : null,
    });
  }
  return { rows, incomplete };
}

/** A client's transactions of one day are one entry, as the team books them now. */
export function groupIntoEntries<T extends { investorId: string | null; taskId: string; row: ZohoTxn }>(items: T[]): T[][] {
  const by = new Map<string, T[]>();
  for (const it of items) {
    const k = `${it.investorId ?? it.taskId}|${it.row.date}`;
    (by.get(k) ?? by.set(k, []).get(k)!).push(it);
  }
  return [...by.values()].sort((a, b) => a[0].row.date.localeCompare(b[0].row.date));
}
