/**
 * The RFQ's PDFs, laid out as the We Care team's own (WCA's printDoc.js): the
 * request an insurer gets, the comparison and the motor quotation a client
 * gets, and the quotation. Words and figures come from documents-core.ts.
 */

import { type Letterhead } from "../pdf/letterhead";
import { C, type Cell, type Row, type Run, Sheet } from "../pdf/sheet";
import { requestGroups, type RfqView } from "./core";
import {
  askNote, categoryOf, columnNames, comparisonName, coversHeading, dmy, type DocKind, gstWords, type Line, matrix, motorLines, NATURE, num, inr, type Party, picks, quotationLines, requestName, scheduleTable, shortInsurer, vehicle,
} from "./documents-core";
import { askedSections, papersFor } from "./form";

type Input = { rfq: RfqView; who: Party; head: Letterhead; approved: string | null };
const today = () => new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });
const shares = (n: number) => [Math.max(1.25, 0.34 * n), ...Array<number>(n).fill(1)];
const typeSize = (n: number) => (n > 6 ? 6.6 : n > 4 ? 7.4 : 8.4);

/** `own` is the team's copy: it may name the insurers asked, which no insurer should see. */
export async function requestDocument({ rfq, who, head }: Input, own: boolean): Promise<Buffer> {
  const s = await Sheet.open(head, `Request for quotation ${rfq.rfqNo}`), d = rfq.details;
  s.letterhead();
  s.titleBand("Request for quotation", [rfq.rfqNo, today()]);
  s.section("Client and requirement");
  s.facts([
    ["Client", who.client], ["Mobile", who.mobile], ["Email", who.email], ["Category", categoryOf(rfq)], ["Policy nature", NATURE[rfq.nature]], ["Policy type", d.cover_type],
    ["Requested IDV", num(d.idv) ? inr(num(d.idv)) : ""], ["Sum insured", rfq.sumInsured ? inr(rfq.sumInsured) : ""],
  ]);
  const groups = requestGroups({ ...rfq, details: { ...d, cover_type: "", idv: "" } });
  for (const sec of askedSections(rfq.policyType, rfq.nature, d, rfq.schedules ?? {})) {
    const rows = (sec.table && rfq.schedules?.[sec.table.key]) || [], count = sec.fields.filter((x) => d[x.key] && !["cover_type", "idv"].includes(x.key)).length;
    if (!count && !rows.length) continue;
    s.section(sec.title);
    if (count) s.facts((groups.find((g) => g.title === sec.title)?.lines ?? []).slice(0, count).map(([k, v]): [string, string] => [k, v.replace(/^Rs\. /, "₹ ")]));
    if (sec.table && rows.length) {
      const t = scheduleTable(sec.table, rows), side = (i: number): Cell["align"] => (t.money[i] ? "right" : "left");
      s.space(3);
      s.table(t.head.map((_, i) => (i === 0 ? 1.7 : 1)), [
        ...t.rows.map((r): Row => r.map((text, i) => ({ text, align: side(i) }))), ...(t.total ? [t.total.map((text, i): Cell => ({ text, align: side(i), bold: true, fill: C.best }))] : []),
      ], { head: t.head.map((text, i) => ({ text, align: side(i), bold: true, fill: C.head, color: C.soft, size: 7.4 })) });
    }
  }
  if (rfq.covers.length) { s.section(coversHeading(rfq), 18); s.chips(rfq.covers); }
  if (rfq.notes) { s.section("Additional notes", 14); s.paragraph([{ b: rfq.notes }]); }
  if (own && rfq.listInsurers && rfq.quotes.length) {
    s.section("Addressed to (insurers)");
    s.table([0.25, 1.6, 1.8], rfq.quotes.map((q, i): Row => [String(i + 1), q.insurer, q.email || "-"]), { head: ["#", "Insurer", "Email"].map((text) => ({ text, bold: true, fill: C.head, color: C.soft, size: 7.4 })) });
  }
  const papers = papersFor(rfq.policyType), files = (rfq.files ?? []).map((f) => (f.slot === "other" ? f.name : papers.find((p) => p.slot === f.slot)?.label ?? f.name));
  if (files.length) { s.section("Enclosures", 18); s.chips([...new Set(files)]); }
  // The ask and the signature stay on one page.
  s.keep(104);
  s.note(askNote(rfq));
  s.space(16);
  s.paragraph(["For ", { b: head.name }]);
  s.space(14);
  s.paragraph(["Authorised Signatory"]);
  return s.close(head.name, `Generated ${today()}`);
}

const label = (l: Line, fill = C.navy, color = C.white): Cell => ({ text: l.label, bold: true, fill, color });
const marked = (l: Line, i: number, fill: Cell["fill"]): Cell => ({ text: l.values[i], align: "center", bold: !!l.mark?.[i] || l.total, color: l.mark?.[i] === "yes" ? C.green : l.mark?.[i] === "no" ? C.red : undefined, fill });

/** The matrix for every policy but motor. */
async function comparisonDocument({ rfq, who, head, approved }: Input): Promise<Buffer> {
  const m = matrix(rfq), { best, taken } = picks(m.quotes, approved), names = columnNames(m.quotes), size = typeSize(m.quotes.length);
  const s = await Sheet.open(head, `Quotation comparison ${rfq.rfqNo}`);
  s.letterhead(`${categoryOf(rfq).toUpperCase()} SUPPORT`);
  const facts: Array<[string, string]> = [["Name", who.client], ["Due date", dmy(rfq.details.prev_expiry || rfq.quoteDueOn) || "-"], ...m.band], pairs: Row[] = [];
  const fact = ([k, v]: [string, string] = ["", ""]): Cell => ({ text: k ? `${k.toUpperCase()} : ${v}` : "", bold: true, fill: C.band });
  for (let i = 0; i < facts.length; i += 2) pairs.push([fact(facts[i]), { ...fact(facts[i + 1]), align: "right" }]);
  s.table([1, 1], pairs, { border: C.band, pad: 3, size: 8.2 });
  s.space(8);
  const tint = (i: number) => (m.quotes[i] === taken ? C.greenSoft : m.quotes[i] === best ? C.yellow : undefined);
  s.table(shares(m.quotes.length), m.lines.map((l): Row => [l.cover ? label(l, C.white, C.ink) : label(l), ...l.values.map((_, i) => marked(l, i, tint(i)))]), {
    size, pad: 3.6, border: C.rule,
    head: [{ text: m.corner, bold: true, fill: C.navy, color: C.white }, ...m.quotes.map((q, i): Cell => ({
      text: names[i], bold: true, align: "center", color: C.white, fill: q === taken ? C.green : q === best ? C.orange : C.blue, sub: q === taken ? "CLIENT APPROVED" : q === best ? "RECOMMENDED" : undefined, subColor: C.white,
    }))],
  });
  closing(s, { rfq, best, taken });
  s.strip(`QUOTE DATE : ${today()}  **  NOTE - ${rfq.validTill ? `QUOTE VALID TILL ${dmy(rfq.validTill)}` : "QUOTE VALID FOR 7 DAYS"}  **`);
  return s.close([head.name, head.email].filter(Boolean).join(" · "), `Generated ${today()}`);
}

type Pick = ReturnType<typeof picks>["best"];
function closing(s: Sheet, v: { rfq: RfqView; best: Pick; taken: Pick; note?: boolean }) {
  const words = (q: NonNullable<Pick>): Run[] => [`${q.insurer}${q.plan ? `, ${q.plan}` : ""} at `, { b: inr(Number(q.premium)) }];
  if (v.best) s.note([{ b: "Our recommendation: " }, ...words(v.best), v.best.notes ? `. ${v.best.notes.replace(/[.\s]+$/, "")}.` : "."], { side: C.orange });
  if (v.taken) s.note([{ b: "Approved by client: " }, ...words(v.taken), "."], { side: C.green });
  if (v.rfq.clientNote) s.note([v.rfq.clientNote]);
}

/** The motor quotation: the client, the vehicle, every insurer side by side, the standing notes and the team. */
async function motorDocument({ rfq, who, head, approved }: Input): Promise<Buffer> {
  const { quotes, kind, lines } = motorLines(rfq), { best, taken } = picks(quotes, approved), names = columnNames(quotes), d = rfq.details, gst = gstWords(quotes);
  const s = await Sheet.open(head, `Motor insurance quotation ${rfq.rfqNo}`), grid = { border: C.rule, pad: 2.3, size: 8.2 };
  const pairs = (list: Array<[string, string]>) => s.table([0.52, 1], list.map(([k, v]): Row => [{ text: k.toUpperCase(), bold: true, fill: C.label }, v]), grid);
  s.bigTitle("MOTOR INSURANCE QUOTATION");
  s.paragraph(["Dear ", { b: who.client }, ","]);
  s.space(4);
  s.paragraph(["Please find below the motor insurance quotation prepared for you. Kindly review the details and feel free to contact us for any queries or clarifications."]);
  s.space(2);
  s.bar("Client information");
  pairs([["Insured name", who.client], ...(who.mobile ? [["Mobile number", who.mobile] as [string, string]] : [])]);
  const car = vehicle(d);
  if (car.length) { s.bar("Vehicle details"); pairs(car); }
  s.bar(`${kind} policy - quote comparison`, C.orange);
  const renewal = (insurer: string) => (rfq.nature === "renewal" || rfq.nature === "port") && !!d.prev_insurer && shortInsurer(insurer) === shortInsurer(d.prev_insurer);
  s.table(shares(quotes.length), lines.map((l): Row => [
    { text: l.label, bold: true, fill: l.total ? C.best : C.label },
    ...l.values.map((text, i): Cell => ({ text, align: "center", bold: l.total || l.mark?.[i] === "no", color: l.mark?.[i] === "no" ? C.red : undefined, fill: l.total ? (quotes[i] === best ? C.greenSoft : C.best) : undefined, size: l.total ? 9.2 : undefined })),
  ]), {
    ...grid, size: typeSize(quotes.length),
    head: [{ text: "INSURER", bold: true, fill: C.label }, ...quotes.map((q, i): Cell => ({
      text: `${names[i]}${renewal(q.insurer) ? " (RENEWAL)" : ""}`, bold: true, align: "center", fill: q === taken ? C.greenSoft : C.label, sub: q === taken ? "CLIENT APPROVED" : q === best ? "RECOMMENDED" : undefined, subColor: C.green,
    }))],
  });
  s.strip(`QUOTE DATE: ${today()}  |  NOTE - ${rfq.validTill ? `QUOTE VALID TILL ${dmy(rfq.validTill)}` : "QUOTE VALID FOR 7 DAYS"}`, C.best, C.greenSoft);
  if (gst) { s.space(5); s.paragraph([{ b: `Please note that above mentioned premium is inclusive of ${gst}` }], 7.8); }
  if (taken) closing(s, { rfq, best: null, taken }); else if (rfq.clientNote) s.note([rfq.clientNote]);
  s.bar("Important points");
  const points: Row[] = [];
  for (let i = 0; i < head.points.length; i += 2) points.push([`• ${head.points[i]}`, head.points[i + 1] ? `• ${head.points[i + 1]}` : ""]);
  s.table([1, 1], points, { ...grid, size: 7.6 });
  if (head.team.length) {
    s.bar("Our team");
    const rows: Row[] = [], cell = (p?: Letterhead["team"][number]): Cell => ({ text: p?.name ?? "", bold: true, color: C.blue, sub: p ? [p.role, p.phone && `M: ${p.phone}`, p.email && `E: ${p.email}`].filter(Boolean).join("\n") : undefined, subColor: C.soft, subBold: false });
    for (let i = 0; i < head.team.length; i += 3) rows.push([0, 1, 2].map((j) => cell(head.team[i + j])));
    s.table([1, 1, 1], rows, grid);
  }
  if (head.address) { s.space(8); s.table([1], [[{ text: head.name, bold: true, align: "center", fill: C.band, sub: head.address, subBold: false }]], grid); }
  return s.close(head.name, `Generated ${today()}`);
}

const TERMS = "Premiums are as quoted by the insurers and are subject to their underwriting, the proposal form and any medical check they ask for. Cover begins only after the insurer receives the premium and issues the policy. Please read the policy wording for the full terms, exclusions and waiting periods.";

/** The quotation: insurer and plan over each column, the premium broken up, the covers and the terms. */
async function quotationDocument({ rfq, who, head, approved }: Input): Promise<Buffer> {
  const q = quotationLines(rfq), { best, taken } = picks(q.quotes, approved), n = q.quotes.length, size = typeSize(n), gst = gstWords(q.quotes), low = q.quotes[0];
  const s = await Sheet.open(head, `Quotation ${rfq.rfqNo}`), kind = categoryOf(rfq);
  s.letterhead(`${kind.toUpperCase()} DESK`);
  s.titleBand(`Insurance quotation - ${kind}`, [rfq.rfqNo, `Date: ${today()}`, ...(rfq.validTill ? [`Valid till: ${dmy(rfq.validTill)}`] : [])]);
  const asked = requestGroups(rfq).filter((g) => g.title !== "Covers and notes").flatMap((g) => g.lines).filter(([k]) => k !== "Policy" && !/claim history/i.test(k));
  const facts: Array<[string, string]> = [["Client", who.client], ["Mobile", who.mobile ?? ""], ["Email", who.email ?? ""], ["Product", rfq.plan || kind], ["New / renewal", NATURE[rfq.nature]], ...asked].filter((x): x is [string, string] => !!x[1]);
  const rows: Row[] = [], pair = (p?: [string, string]): Cell[] => [{ text: p?.[0] ?? "", color: C.faint }, { text: p?.[1].replace(/^Rs\. /, "₹ ") ?? "", bold: true }];
  for (let i = 0; i < facts.length; i += 2) rows.push([...pair(facts[i]), ...pair(facts[i + 1])]);
  s.table([0.62, 1, 0.62, 1], rows, { size: 7.8, pad: 3, border: C.hair });
  s.space(9);
  const tint = (i: number) => (q.quotes[i] === taken ? C.best : q.quotes[i] === best ? C.pick : undefined);
  const line = (l: Line): Row => [{ text: l.label, bold: true, fill: C.head, color: C.navy }, ...l.values.map((_, i) => ({ ...marked(l, i, tint(i)), bold: !!l.mark?.[i] }))];
  s.table(shares(n), [
    ...q.terms.map(line), ...q.premium.map(line),
    [{ text: q.total.label, bold: true, fill: C.navy, color: C.white }, ...q.total.values.map((text, i): Cell => ({ text, bold: true, align: "center", fill: C.yellow, size: size + 1.2, sub: n > 1 && q.quotes[i] === low ? "LOWEST" : undefined, subColor: C.green }))],
    ...(q.covers.length ? [[{ text: "COVERS INCLUDED", bold: true, fill: C.band, color: C.soft, size: 7, span: n + 1 }] as Row, ...q.covers.map(line)] : []),
    ...(q.remarks ? [line(q.remarks)] : []),
  ], {
    size, pad: 4, border: C.rule,
    head: [{ text: `${n} option${n === 1 ? "" : "s"} compared`, bold: true, fill: C.deep, color: C.white }, ...q.quotes.map((x): Cell => ({
      text: x.insurer, bold: true, align: "center", color: C.white, fill: x === taken ? C.green : x === best ? C.orange : C.blue, sub: [x.plan, x === taken ? "CLIENT APPROVED" : x === best ? "RECOMMENDED" : ""].filter(Boolean).join(", ") || undefined, subColor: C.white,
    }))],
  });
  closing(s, { rfq, best, taken });
  s.strip([rfq.validTill ? `THIS QUOTATION IS VALID TILL ${dmy(rfq.validTill)}` : "QUOTATION VALID FOR 7 DAYS", gst && `PREMIUMS INCLUDE ${gst}`].filter(Boolean).join("  ·  "));
  s.space(8);
  s.paragraph([TERMS], 7, C.faint);
  return s.close([head.name, head.email].filter(Boolean).join(" · "), `Generated ${today()}`);
}

/** What the client gets: motor and RFQ comparisons as the team sends them, a typed quotation as a quotation. */
export async function clientDocument(v: Input, kind: DocKind): Promise<{ pdf: Buffer; name: string }> {
  const quotation = kind === "quotation" && (v.rfq.policyType !== "motor" || !!v.rfq.direct);
  const pdf = quotation ? await quotationDocument(v) : v.rfq.policyType === "motor" ? await motorDocument(v) : await comparisonDocument(v);
  return { pdf, name: comparisonName(v.rfq, v.who.client) };
}
export const requestFileName = requestName;
