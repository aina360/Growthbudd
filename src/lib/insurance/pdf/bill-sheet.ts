/** The claim bill sheet: whose claim it is, every bill, the total, and a line for the policy holder's signature. */

import type { Letterhead } from "./letterhead";
import { C, type Cell, type Row, Sheet } from "./sheet";

const inr = (v: number) => `₹ ${v.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
export type BillSheet = { facts: Array<[string, string | null | undefined]>; bills: Array<{ date: string; no: string; from: string; type: string; amount: number; note: string }>; total: number };

export async function billSheetDocument(head: Letterhead, v: BillSheet): Promise<Buffer> {
  const today = new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });
  const s = await Sheet.open(head, "Claim bill sheet"), noted = v.bills.some((b) => b.note), text = (t: string): Cell => ({ text: t || "-" });
  s.letterhead();
  s.titleBand("Claim bill sheet", [`Date ${today}`]);
  s.space(4);
  s.facts(v.facts.map(([k, x]) => [k, x?.trim() || "-"]));
  s.space(6);
  const heads = ["No.", "Bill date", "Bill no.", "From", "Type", "Amount (₹)", ...(noted ? ["Note"] : [])];
  s.table([0.35, 0.8, 0.8, 1.5, 0.9, 0.9, ...(noted ? [1.3] : [])], [
    ...v.bills.map((b, i): Row => [String(i + 1), text(b.date), text(b.no), text(b.from), text(b.type), { text: inr(b.amount), align: "right" }, ...(noted ? [{ text: b.note, color: C.red, size: 7 }] : [])]),
    [{ text: `Total (${v.bills.length} bill${v.bills.length === 1 ? "" : "s"})`, bold: true, fill: C.best, span: 5 }, { text: inr(v.total), bold: true, align: "right", fill: C.best }, ...(noted ? [{ text: "", fill: C.best }] : [])],
  ], { head: heads.map((t, i) => ({ text: t, bold: true, fill: C.head, color: C.soft, size: 7.4, align: i === 5 ? "right" : "left" })) });
  s.keep(60);
  s.space(38);
  s.paragraph(["Signature of the policy holder: ______________________________"]);
  return s.close(head.name, `Generated ${today}`);
}
