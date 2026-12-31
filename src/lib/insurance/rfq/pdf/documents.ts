/**
 * The three insurance documents, laid out as the WCA CRM printed them: the
 * request to insurers, the motor quotation, and the quotation for every other
 * line. Pure: the caller gives the request, the quotes and the firm's details.
 */

import { NATURES, received, typeLabel, type QuoteView, type RfqView } from "../core";
import { askedSections, papersFor, quoteTermsFor, riskOf, RFQ_CATEGORIES, categoryOf, type RfqSection, type RfqTable, type Rows } from "../form";
import { Sheet, type Cell, type Run, type TableRow, type Text } from "./sheet";

export type TeamContact = { name: string; role: string; phone: string; email: string };
/** Who the PDF is from. */
export type PdfFirm = { name: string; address: string; phone: string; email: string; logo: Uint8Array | null; team: TeamContact[] };
export type PdfClient = { name: string; mobile: string | null; email: string | null };
export type DocInput = {
  rfq: RfqView; client: PdfClient; firm: PdfFirm; today: string;
  /** The insurer the client chose. */
  approved?: string | null;
};

const n = (v: unknown) => Number(String(v ?? "").replace(/[^0-9.]/g, "")) || 0;
const plain = (v: unknown) => n(v).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const inr = (v: unknown) => `₹ ${plain(v)}`;
const DAY = /^\d{4}-\d{2}-\d{2}/;
const dmy = (v: string | null | undefined) => (v && DAY.test(v) ? v.slice(0, 10).split("-").reverse().join("-") : v ?? "");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const longDay = (iso: string) => `${iso.slice(8, 10)} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const pct = (v: string | undefined) => (v ? `${v.replace(/\s*%/, "")}%` : "");
const natureOf = (r: RfqView) => NATURES.find(([k]) => k === r.nature)?.[1] ?? r.nature;
export const categoryName = (r: RfqView) => { const c = categoryOf(r.policyType, r.details.line); return RFQ_CATEGORIES.find((x) => x.value === c)?.label ?? typeLabel(r.policyType); };
const clean = (v: string | null | undefined) => (v ?? "").replace(/[/:*?"<>|\\]+/g, "").replace(/\s+/g, " ").trim();
/** "Motor_Renewal_Client", and "Client - GJ01AB1234". */
export const requestFileName = (r: RfqView, client: string) => `${[categoryName(r), natureOf(r), client].map(clean).filter(Boolean).join("_")}.pdf`;
export const quotationFileName = (r: RfqView, client: string) => `${[client, r.details.reg_no].map(clean).filter(Boolean).join(" - ") || "Quotation"}.pdf`;

/** An insurer's name as a narrow column shows it. */
export function shortInsurer(name: string): string {
  const s = name.toLowerCase();
  const known: Array<[string, string]> = [["digit", "DIGIT"], ["tata", "TATA"], ["bajaj", "BAJAJ"], ["hdfc", "HDFC"], ["icici", "ICICI"], ["reliance", "RELIANCE"], ["future", "FUTURE"], ["sbi", "SBI"], ["new india", "NEW INDIA"], ["national", "NATIONAL"], ["oriental", "ORIENTAL"], ["united", "UNITED"], ["chola", "CHOLA"], ["kotak", "KOTAK"], ["liberty", "LIBERTY"], ["royal", "ROYAL"], ["iffco", "IFFCO"], ["shriram", "SHRIRAM"], ["zuno", "ZUNO"], ["universal", "USGI"]];
  return known.find(([k]) => s.includes(k))?.[1] ?? name.trim().split(/\s+/)[0].toUpperCase();
}
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/* ───────────────────────────── shared parts ───────────────────────────── */

const INK = "#1a2230", BLUE = "#1b6fb0", GREY = "#5b6472", FAINT = "#8994a6", RULE = "#dce3ec";

/** Logo and address on the left, contacts on the right. */
async function letterhead(s: Sheet, firm: PdfFirm, desk?: string) {
  const img = firm.logo && (await s.image(firm.logo)), top = s.y;
  let left = top;
  if (img) left += s.picture(img, s.left, top, { w: 260, h: 58 }).h + 7;
  else left = s.drawLines(s.lines(firm.name, 330, { size: 20, bold: true, color: BLUE }), s.left, top, 330, { size: 20, bold: true, color: BLUE }) + 3;
  const sub = { size: 10.5, color: GREY, lead: 1.5 }, right = { size: 10.5, color: GREY, lead: 1.6, align: "right" as const };
  if (firm.address) left = s.drawLines(s.lines(firm.address, 300, sub), s.left, left, 300, sub);
  let r = top;
  const rx = s.left + s.width - 320;
  if (desk) r = s.drawLines(s.lines({ t: desk, b: true, c: "#e9531e", size: 12 }, 320, right), rx, r, 320, right);
  for (const line of [firm.email, firm.phone].filter(Boolean)) r = s.drawLines(s.lines(line, 320, right), rx, r, 320, right);
  s.y = Math.max(left, r) + 12;
  s.hline(s.left, s.y, s.width, BLUE, 3);
  s.gap(3);
}

function foot(s: Sheet, firm: PdfFirm, today: string) {
  s.need(50);
  s.gap(24);
  s.hline(s.left, s.y, s.width, RULE);
  s.gap(10);
  const st = { size: 10, color: FAINT };
  s.drawLines(s.lines([firm.name, firm.email].filter(Boolean).join(" · "), s.width - 160, st), s.left, s.y, s.width - 160, st);
  s.drawLines(s.lines(`Generated ${longDay(today)}`, 150, st), s.left + s.width - 150, s.y, 150, { ...st, align: "right" });
}

/* ───────────────────────────── the request ───────────────────────────── */

const ADDON_HEAD: Record<string, string> = { travel: "Covers Requested", workmen_comp: "Extensions Requested", group_personal_accident: "Extensions Requested", fire: "Perils & Add-ons Requested", home: "Covers & Add-ons Requested", marine: "Extensions Requested" };
const LINE_HEAD: Record<string, string> = { Engineering: "Extensions Requested", Liability: "Extensions Requested", "Group Term Life": "Riders Requested" };
const SECTION_HEAD: Record<string, string> = {
  "motor:Vehicle": "Vehicle / RC Details", "motor:Previous policy and claims": "Previous Policy & NCB", "workmen_comp:Business": "Business / Insured Details", "workmen_comp:Employees and wages": "Employees & Wage Roll",
  "group_personal_accident:Business": "Business / Insured Details", "group_personal_accident:Members and sum insured": "Members & Capital Sum Insured", "group_health:Business": "Business / Insured Details", "group_health:Group and sum insured": "Group & Sum Insured",
  "health:Cover": "Policy & Sum Insured", "travel:Trip": "Trip & Cover", "fire:Risk": "Risk / Occupancy Details", "home:Property": "Property Details", "marine:Consignment and transit": "Consignment, Transit & Cover",
  "general_other:Liability": "Cover & Insured Details", "general_other:Project": "Project / Risk Details", "life_other:Group": "Business / Insured Details",
};
const TABLE_HEAD: Record<string, string> = { wage_cats: "Employees & Wage Roll", member_cats: "Members & Capital Sum Insured", health_members: "Members to Cover", travellers: "Travellers", asset_schedule: "Property / Asset Schedule", home_schedule: "Sum Insured Sections", life_cats: "Member Schedule & Sum Assured", claim_history: "Claim History" };
/** Tables of so many people at so much each: the last column is the two multiplied. */
const EACH: Record<string, [string, string]> = { wage_cats: ["wages", "Category wages (₹)"], member_cats: ["csi", "Category CSI (₹)"], life_cats: ["sa", "Category SA (₹)"] };
/** Asked for the policy, of no use to an insurer who quotes. */
const NOT_ON_REQUEST = new Set(["Finance and nominee", "Cover required"]);

const sumOf = (rows: Rows | undefined, ...keys: string[]) => (rows ?? []).reduce((a, r) => a + keys.reduce((p, k) => p * n(r[k]), 1), 0);
const fact = (r: RfqView, x: RfqSection["fields"][number]): [string, string] => {
  const v = r.details[x.key];
  return [x.label.replace(/ \(₹\)$/, ""), x.kind === "money" ? inr(v) : x.kind === "date" ? dmy(v) : v];
};

/** Label over value, three to a row. */
function facts(s: Sheet, list: Array<[string, string | null | undefined]>) {
  const shown = list.filter(([, v]) => String(v ?? "").trim()), gap = 22, w = (s.width - 2 * gap) / 3;
  const ks = { size: 9.5, bold: true, color: FAINT, lead: 1.3 }, vs = { size: 12, bold: true, color: "#10161f", lead: 1.3 };
  for (let i = 0; i < shown.length; i += 3) {
    const row = shown.slice(i, i + 3).map(([k, v]) => ({ k: s.lines(k.toUpperCase(), w, ks), v: s.lines(String(v), w, vs) }));
    const h = Math.max(...row.map((c) => s.heightOf(c.k, ks) + 1 + s.heightOf(c.v, vs)));
    s.need(h);
    row.forEach((c, j) => s.drawLines(c.v, s.left + j * (w + gap), s.drawLines(c.k, s.left + j * (w + gap), s.y, w, ks) + 1, w, vs));
    s.gap(h + 7);
  }
}
function heading(s: Sheet, title: string, keep = 60) {
  s.need(keep + 30);
  s.gap(16);
  s.text(title.toUpperCase(), { size: 11, bold: true, color: BLUE });
  s.gap(4);
  s.hline(s.left, s.y, s.width, RULE);
  s.gap(9);
}
const TABLE = { border: RULE, pad: [6, 9] as [number, number], size: 11 };
const th = (text: string, right = false): Cell => ({ text: text.toUpperCase(), bold: true, bg: "#f4f7fb", color: "#47536a", size: 9.5, align: right ? "right" : "left" });

/** One of the form's tables as WCA printed it, with what it comes to. */
function schedule(s: Sheet, t: RfqTable, rows: Rows) {
  const each = EACH[t.key], number = (c: RfqTable["columns"][number]) => c.kind === "money" || c.kind === "number", count = t.columns.some((c) => c.key === "count");
  const cols = t.columns.filter((c) => c.key !== "name" || rows.some((r) => r.name));
  const line = (r: Rows[number]): TableRow => ({ cells: [
    ...cols.map((c): Cell => ({ text: c.kind === "money" ? (r[c.key] ? plain(r[c.key]) : "—") : r[c.key] || "—", align: number(c) ? "right" : "left" })),
    ...(each ? [{ text: plain(n(r.count) * n(r[each[0]])), align: "right" as const }] : []),
  ] });
  const money = cols.filter((c) => c.kind === "money");
  const total = (first: string): TableRow => ({ cells: [
    ...cols.map((c, i): Cell => ({ text: i === 0 ? first : c.key === "count" ? String(sumOf(rows, "count")) : !each && c.kind === "money" ? plain(sumOf(rows, c.key)) : "", bold: true, bg: "#e3f7ec", align: number(c) ? "right" : "left" })),
    ...(each ? [{ text: plain(sumOf(rows, "count", each[0])), bold: true, bg: "#e3f7ec", align: "right" as const }] : []),
  ] });
  s.table([
    { head: true, cells: [...cols.map((c) => th(c.label, number(c))), ...(each ? [th(each[1], true)] : [])] },
    ...rows.map(line),
    ...(money.length || count ? [total(t.key === "claim_history" ? `${rows.length} claim${rows.length === 1 ? "" : "s"}` : "Total")] : []),
  ], [...cols.map((c) => (number(c) ? 1 : 1.6)), ...(each ? [1.2] : [])], TABLE);
}

function closingNote(r: RfqView): Text {
  const d = r.details, t = r.schedules ?? {}, b = (v: string): Run => ({ t: v, b: true }), by: Text[] = r.replyBy ? [" by ", b(dmy(r.replyBy))] : [];
  const si = r.sumInsured ? inr(r.sumInsured) : null, line = r.policyType === "general_other" || r.policyType === "life_other" ? d.line : r.policyType;
  const people = (key: string) => String(sumOf(t[key], "count")), eldest = (rows?: Rows) => Math.max(0, ...(rows ?? []).map((x) => n(x.age)));
  const end = " Please quote your best terms.", k = "Kindly provide your most competitive";
  const of = (...x: Array<Text | Text[]>) => x.flat(2) as Array<string | Run>;
  // Each says the figure an underwriter prices on; without it, the general sentence.
  if (line === "workmen_comp" && t.wage_cats?.length) return of(`${k} rate per mille (‰) on the declared monthly wage roll of `, b(inr(sumOf(t.wage_cats, "count", "wages"))), " for ", b(people("wage_cats")), " employees", by, ", along with the medical extension premium and the requested extensions.", end);
  if (line === "group_personal_accident" && t.member_cats?.length) return of(`${k} rate per mille (‰) on the total capital sum insured of `, b(inr(sumOf(t.member_cats, "count", "csi"))), " for ", b(people("member_cats")), " members", by, ", covering Accidental Death, PTD & PPD, along with the requested TTD / medical extensions.", end);
  if (line === "group_health" && si) return of(`${k} per-family premium for a sum insured of `, b(si), ` (${d.family || "family floater"})`, ...(n(d.lives) ? [" covering ", b(d.lives), " lives"] : []), by, ", along with maternity, PED-waiver and the requested add-ons.", end);
  if (line === "fire" && si) return of(`${k} rate per mille (‰) on the total sum insured of `, b(si), " across the asset schedule", by, ", covering Fire & Special Perils along with the requested perils (STFI, earthquake, terrorism, BI).", end);
  if (line === "home" && si) return of(`${k} rate per mille (‰) on the total sum insured of `, b(si), " (building + contents)", by, ", covering fire & allied perils along with the requested sections (burglary, all-risk, liability).", end);
  if (line === "marine" && si) return of(`${k} rate per mille (‰) on the consignment value of `, b(si), ` for transit ${[d.from, d.to].filter(Boolean).join(" to ") || "—"} (${d.basis || "ICC"})`, by, ", along with the requested extensions.", end);
  if (line === "Liability" && n(d.limit_aoy)) return of(`${k} premium for a limit of indemnity of `, b(inr(d.limit_aoy)), ` (AOY) — ${d.liability_type || "Liability"}`, by, ", along with the requested extensions (retroactive cover, worldwide jurisdiction, legal costs).", end);
  if (line === "Engineering" && n(d.project_value)) return of(`${k} rate per mille (‰) on the project / plant value of `, b(inr(d.project_value)), ` — ${d.eng_type || "engineering"}`, by, ", along with the requested extensions (TPL, escalation, maintenance).", end);
  if (line === "Group Term Life" && t.life_cats?.length) return of(`${k} rate per mille (‰) on the total sum assured of `, b(inr(sumOf(t.life_cats, "count", "sa"))), " for ", b(people("life_cats")), " members", by, ", covering death benefit along with the requested riders (ADB, PTD, CI).", end);
  if (line === "health" && si) return of(`${k} premium for a sum insured of `, b(si), ` (${d.plan_type || "floater"})`, ...(t.health_members?.length ? [" covering ", b(String(t.health_members.length)), ` members${eldest(t.health_members) ? ` (eldest ${eldest(t.health_members)} yr)` : ""}`] : []), by, ", along with the requested add-ons.", end);
  if (line === "travel" && n(d.si_usd)) return of(`${k} premium for a medical cover of `, b(`USD ${plain(d.si_usd)}`), ` (${[d.trip || "single trip", d.region].filter(Boolean).join(", ")})`, ...(t.travellers?.length ? [" for ", b(String(t.travellers.length)), ` traveller(s)${eldest(t.travellers) ? `, eldest ${eldest(t.travellers)} yr` : ""}`] : []), by, ", along with the covers requested and any deductible.", end);
  if (line === "motor") return of(`${k} quotation for the above risk`, by, ", including IDV, own-damage & third-party premium and the requested add-on covers.", end);
  return of(`${k} quotation for the above risk`, by, ", along with the requested covers.", end);
}

/** `insurers`: printed under "Addressed To"; an insurer's own copy names only itself. `papers`: what goes with it. */
export async function requestDocument(v: DocInput & { insurers?: Array<{ insurer: string; email: string | null }>; papers?: string[] }): Promise<Buffer> {
  const { rfq: r, client, firm, today } = v, s = await Sheet.make(requestFileName(r, client.name).replace(/\.pdf$/, "")), d = r.details;
  const product = r.policyType === "motor" ? [d.make, d.model].filter(Boolean).join(" ") || d.make_model : riskOf(r.policyType, d);
  await letterhead(s, firm);

  s.gap(16);
  s.rect(s.left, s.y, s.width, 46, { bg: "#eef4fa" });
  s.rect(s.left, s.y, 4, 46, { bg: "#e9531e" });
  s.drawLines(s.lines("REQUEST FOR QUOTATION", 380, { size: 15, bold: true }), s.left + 18, s.y + 13, 380, { size: 15, bold: true, color: "#10161f" });
  const meta = { size: 11, color: "#47536a", align: "right" as const, lead: 1.4 };
  s.drawLines(s.lines([{ t: r.rfqNo, b: true, c: "#10161f" }, `\n${longDay(today)}`], 260, meta), s.left + s.width - 274, s.y + 8, 260, meta);
  s.gap(46 + 4);

  heading(s, "Client & Requirement");
  facts(s, [
    ["Client", client.name], ["Mobile", client.mobile], ["Email", client.email], ["Category", categoryName(r)], ["Policy Nature", natureOf(r)], ["Policy Type", d.cover_type],
    ["Product / Risk", product === d.cover_type ? null : product], ["Requested IDV", n(d.idv) ? inr(d.idv) : null], ["Chassis IDV", n(d.chassis_idv) ? inr(d.chassis_idv) : null], ["Body IDV", n(d.body_idv) ? inr(d.body_idv) : null],
    [r.policyType.startsWith("life") || r.policyType === "term" ? "Sum Assured" : "Sum Insured", r.sumInsured ? inr(r.sumInsured) : null],
  ]);

  // NCB goes with the previous policy, when that is on the page.
  const withPrevious = r.policyType === "motor" && askedSections(r.policyType, r.nature, d, r.schedules ?? {}).some((x) => x.previous);
  const shownAbove = new Set(["cover_type", "line", ...(withPrevious ? ["ncb"] : [])]);
  for (const x of askedSections(r.policyType, r.nature, d, r.schedules ?? {})) {
    if (NOT_ON_REQUEST.has(x.title)) continue;
    const list = x.fields.filter((f) => !shownAbove.has(f.key) && d[f.key]).map((f) => fact(r, f)), rows = (x.table && r.schedules?.[x.table.key]) || [];
    if (x.previous && withPrevious && d.ncb) list.push(["NCB %", pct(d.ncb)]);
    const title = SECTION_HEAD[`${r.policyType}:${x.title}`] ?? x.title, tableTitle = x.table ? TABLE_HEAD[x.table.key] ?? x.table.title : "";
    if (list.length) { heading(s, title); facts(s, list); }
    if (x.table && rows.length) { if (!list.length || tableTitle !== title) heading(s, tableTitle, 80); else s.gap(4); schedule(s, x.table, rows); }
  }

  if (r.covers.length) { heading(s, LINE_HEAD[d.line] ?? ADDON_HEAD[r.policyType] ?? "Add-on Covers Requested", 30); s.chips(r.covers, { size: 10.5, color: "#124d80" }, { bg: "#eef4fa", border: "#cfe0f0" }); }
  if (r.notes) { heading(s, "Additional Notes", 20); s.text(r.notes, { size: 12, color: INK }); }
  if (v.insurers?.length) {
    heading(s, "Addressed To (Insurers)");
    s.table([{ head: true, cells: [th("#"), th("Insurer"), th("Email")] }, ...v.insurers.map((q, i) => ({ cells: [{ text: String(i + 1) }, { text: q.insurer }, { text: q.email || "—" }] }))], [0.4, 3, 3], TABLE);
  }
  if (v.papers?.length) { heading(s, "Enclosures", 30); s.chips(v.papers, { size: 10.5, color: "#124d80" }, { bg: "#eef4fa", border: "#cfe0f0" }); }

  s.gap(18);
  s.box(closingNote(r), { size: 11, color: "#47536a", lead: 1.6 }, { bg: "#f7f9fc", border: "#e3e7ee", pad: [11, 13] });
  s.need(130);
  s.gap(30);
  s.text(["For ", { t: firm.name, b: true }], { size: 11, color: "#10161f" });
  s.gap(16);
  s.text("Authorised Signatory", { size: 11, color: "#10161f" });
  foot(s, firm, today);
  return s.done();
}

/** What a paper is called on the request. */
export const paperLabel = (r: RfqView, documentId: string, name: string) => {
  const f = r.files?.find((x) => x.documentId === documentId), p = f && f.slot !== "other" && papersFor(r.policyType).find((x) => x.slot === f.slot);
  return p ? p.label : name;
};

/* ───────────────────────────── the motor quotation ───────────────────────────── */

const POINTS = [
  "24x7 claim assistance is available.", "Please ensure NCB declaration is accurate.", "Claim must be reported within 3 days of the incident.", "Kindly cross-check all details mentioned in the quotation.",
  "Cashless benefit is available at network garages.", "In case of theft, FIR must be lodged within 48 hours.", "Third party liability is as per Government law.",
];
const VALID_DAYS = 7;
/** Rows of quotes: the ones asked for first, then what an insurer adds. */
const coversOf = (r: RfqView, quotes: QuoteView[]) => [...new Set([...r.covers, ...quotes.flatMap((q) => q.covers)])];
const pickOf = (quotes: QuoteView[]) => quotes.find((q) => q.recommended) ?? quotes[0];
const landscape = (quotes: unknown[]) => quotes.length > 6;

async function motorDocument(v: DocInput): Promise<Buffer> {
  const { rfq: r, client, firm, today } = v, d = r.details, quotes = received(r.quotes), s = await Sheet.make(quotationFileName(r, client.name).replace(/\.pdf$/, ""), landscape(quotes));
  const best = pickOf(quotes), approved = quotes.find((q) => same(q.insurer, v.approved)), NAVY = "#1f5fa8", LINE = "#c3d3e6", PALE = "#dce8f6";
  const bar = (t: string, bg = NAVY, keep = 60) => { s.need(keep + 34); s.gap(8); s.box(t.toUpperCase(), { size: 13, bold: true, color: "#ffffff" }, { bg, pad: [5, 9] }); };
  const pairs = (list: Array<[string, string | null | undefined]>) => s.table(list.map(([k, x]) => ({ cells: [{ text: k.toUpperCase(), bold: true, bg: PALE }, { text: x || " " }] })), [34, 66], { border: LINE, pad: [4, 8], size: 11 });

  const img = firm.logo && (await s.image(firm.logo)), title = { size: 25, bold: true, color: NAVY }, top = s.y;
  const right = img ? s.picture(img, s.left + s.width - 200, top, { w: 200, h: 62 }, true).h : s.drawLines(s.lines(firm.name, 200, { size: 15, bold: true }), s.left + s.width - 200, top, 200, { size: 15, bold: true, color: NAVY, align: "right" }) - top;
  const end = s.drawLines(s.lines("MOTOR INSURANCE QUOTATION", s.width - 216, title), s.left, top + 6, s.width - 216, title);
  s.y = Math.max(end, top + right) + 14;
  s.text(["Dear ", { t: client.name, b: true }, ",\n\nPlease find below the motor insurance quotation prepared for you.\nKindly review the details and feel free to contact us for any queries or clarifications."], { size: 12, lead: 1.55 });
  s.gap(8);

  bar("Client Information");
  pairs([["Insured Name", client.name], ["Mobile Number", client.mobile]]);
  bar("Vehicle Details");
  pairs([
    ["Registration Number", d.reg_no], ["Make", d.make || d.make_model], ["Model", [d.model, d.variant].filter(Boolean).join(" ")], ["Year of Manufacture", d.year], ["Fuel Type", d.fuel],
    ["Any Claims During Policy Period", d.claim_taken || d.claims], ["Insurance Due Date", dmy(d.prev_expiry || r.renews?.dueOn)], ["Renewal NCB", pct(d.ncb)],
  ]);

  const kind = (d.cover_type || "Package").replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+only/i, "").trim(), odOnly = /own damage/i.test(d.cover_type ?? "");
  const renewal = (q: QuoteView) => ["renewal", "port"].includes(r.nature) && !!d.prev_insurer && shortInsurer(q.insurer) === shortInsurer(d.prev_insurer);
  const names = quotes.map((q) => shortInsurer(q.insurer)), size = quotes.length > 4 ? 10 : 11;
  // Covers nobody recorded are not a "no".
  const yes = (on: boolean): Cell => ({ text: on ? "YES" : "NO", bold: true, color: on ? INK : "#e02424", align: "center" });
  const line = (label: string, of: (q: QuoteView) => string): TableRow => ({ cells: [{ text: label, bold: true, bg: PALE }, ...quotes.map((q): Cell => ({ text: of(q), align: "center" }))] });
  bar(`${kind} Policy - Quote Comparison`, "#e8531e", 160);
  s.table([
    { head: true, cells: [{ text: "INSURER", bold: true, bg: PALE }, ...quotes.map((q, i): Cell => ({
      // Two insurers with one short name are told apart by the full one.
      text: `${names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : q.insurer.toUpperCase()}${renewal(q) ? "\n(RENEWAL)" : ""}`, bold: true, align: "center", bg: q === approved ? "#bfe5cb" : PALE,
      ...(q === approved ? { under: { t: "CLIENT APPROVED", c: "#16874e", size: 7.5 } } : q === best ? { under: { t: "RECOMMENDED", c: "#16874e", size: 7.5 } } : {}),
    }))] },
    ...(quotes.some((q) => q.plan) ? [line("Plan", (q) => q.plan || "—")] : []),
    line("NCB", (q) => pct(q.terms?.ncb || d.ncb) || (r.nature === "new" ? "0%" : "—")),
    line("IDV", (q) => (n(q.terms?.idv) || n(d.idv) || q.sumInsured ? plain(n(q.terms?.idv) || n(d.idv) || q.sumInsured) : "—")),
    ...coversOf(r, quotes).map((c) => ({ cells: [{ text: c, bold: true, bg: PALE }, ...quotes.map((q): Cell => (q.covers.length ? yes(q.covers.includes(c)) : { text: "—", align: "center" }))] })),
    { cells: [{ text: "Third Party Liability", bold: true, bg: PALE }, ...quotes.map(() => yes(!odOnly))] },
    { cells: [{ text: "TOTAL PREMIUM (RS.)", bold: true, bg: "#d9ecd9", size: size + 1 }, ...quotes.map((q): Cell => ({ text: plain(q.premium), bold: true, align: "center", size: size + 1.5, bg: q === best ? "#9fd49f" : "#d9ecd9" }))] },
  ], [quotes.length > 4 ? 26 : 34, ...quotes.map(() => (quotes.length > 4 ? 74 : 66) / quotes.length)], { border: LINE, pad: [4, 6], size });

  s.gap(8);
  s.box(`QUOTE DATE: ${dmy(today)}  |  NOTE - QUOTE VALID ${r.validTill ? `TILL ${dmy(r.validTill)}` : `FOR ${VALID_DAYS} DAYS`}`, { size: 12, bold: true, align: "center" }, { bg: "#dcefd9", pad: [8, 8] });
  s.gap(8);
  // Goods vehicles carry two rates of GST.
  s.text(`Please note that above mentioned premium is inclusive of ${d.vehicle_class === "GCV" ? "GST" : "18% GST"}`, { size: 10.5, bold: true });
  if (approved) { s.gap(8); s.box([{ t: "Approved by client: ", b: true }, `${approved.insurer} at `, { t: plain(approved.premium), b: true }, "."], { size: 11, color: "#47536a", lead: 1.6 }, { bg: "#f7f9fc", border: "#e3e7ee", pad: [9, 13], bar: { color: "#16874e", width: 3 } }); }
  if (r.clientNote) { s.gap(8); s.box(r.clientNote, { size: 11, color: "#47536a", lead: 1.6 }, { bg: "#f7f9fc", border: "#e3e7ee", pad: [9, 13] }); }

  bar("Important Points", NAVY, 90);
  const half = Math.ceil(POINTS.length / 2), list = { size: 10.5, lead: 1.7 }, col = (s.width - 18 - 24) / 2;
  const sides = [POINTS.slice(0, half), POINTS.slice(half)].map((p) => s.lines(p.map((x) => `• ${x}`).join("\n"), col, list)), h = Math.max(...sides.map((x) => s.heightOf(x, list))) + 12;
  s.rect(s.left, s.y, s.width, h, { border: LINE });
  sides.forEach((x, i) => s.drawLines(x, s.left + 9 + i * (col + 24), s.y + 6, col, list));
  s.gap(h);

  if (firm.team.length) {
    bar("Our Team", NAVY, 64);
    const cell = (p?: TeamContact): Cell => ({ size: 10, text: p ? [{ t: p.name, b: true, c: NAVY, size: 11.5 }, `\n${[p.role, p.phone && `M: ${p.phone}`, p.email && `E: ${p.email}`].filter(Boolean).join("\n")}`] : " " });
    const rows: TableRow[] = [];
    for (let i = 0; i < firm.team.length; i += 3) rows.push({ cells: [0, 1, 2].map((j) => cell(firm.team[i + j])) });
    s.table(rows, [1, 1, 1], { border: LINE, pad: [6, 9], size: 10, lead: 1.4 });
  }
  s.gap(8);
  s.box([{ t: firm.name, b: true }, ...(firm.address ? [`\n${firm.address.replace(/\n/g, ", ")}`] : [])], { size: 10.5, align: "center", lead: 1.5 }, { bg: "#e6eef8", border: NAVY, pad: [7, 9] });
  return s.done();
}

/* ───────────────────────────── every other quotation ───────────────────────────── */

const FACT_KEYS = new Set(["plan_type", "room_rent", "trip", "destination", "region", "depart_date", "return_date", "reg_no", "make", "model", "variant", "make_model", "year", "fuel", "vehicle_class", "trade", "lives", "family", "occupancy", "property", "goods", "mode", "liability_type", "limit_aoy", "eng_type", "project", "project_value", "term", "pay_term", "prev_insurer", "prev_expiry"]);
/** The parts a premium is made of, printed under one another before the total. */
const PARTS = ["od", "tp", "basic", "medical", "addon"];

async function quotationDocument(v: DocInput): Promise<Buffer> {
  const { rfq: r, client, firm, today } = v, d = r.details, quotes = received(r.quotes), s = await Sheet.make(quotationFileName(r, client.name).replace(/\.pdf$/, ""), landscape(quotes));
  const category = categoryName(r), risk = riskOf(r.policyType, d), motor = r.policyType === "motor", best = pickOf(quotes), approved = quotes.find((q) => same(q.insurer, v.approved)), lowest = quotes[0];
  const DARK = "#0e3a5f", LINE = "#c9d3df", product = r.plan || category, si = motor ? "IDV" : "Sum insured";
  await letterhead(s, firm, `${category.toUpperCase()} DESK`);

  s.gap(14);
  const h1 = { size: 19, bold: true, color: DARK }, no = { size: 11, color: GREY, align: "right" as const, lead: 1.6 }, top = s.y;
  const right = s.drawLines(s.lines([{ t: r.rfqNo, b: true, c: DARK, size: 12.5 }, `\nDate: ${longDay(today)}`, ...(r.validTill ? ["\nValid till: ", { t: dmy(r.validTill), b: true, c: DARK }] : [])], 200, no), s.left + s.width - 200, top, 200, no);
  const lines = s.lines(`Insurance Quotation — ${product}`, s.width - 220, h1), tall = s.heightOf(lines, h1);
  s.drawLines(lines, s.left, Math.max(top, right - tall), s.width - 220, h1);
  s.y = Math.max(right, top + tall) + 10;

  // What is quoted for, two to a row.
  const sections = askedSections(r.policyType, r.nature, d, r.schedules ?? {});
  const known: Array<[string, string | null | undefined]> = [
    ["Client", client.name], ["Mobile", client.mobile], ["Email", client.email], ["Product", product], ["Category", product !== category ? category : null], ["Policy type", d.cover_type], ["New / renewal", natureOf(r)],
    [si, motor ? (n(d.idv) ? inr(d.idv) : null) : r.sumInsured ? inr(r.sumInsured) : null],
    ...sections.flatMap((x) => [
      ...x.fields.filter((f) => FACT_KEYS.has(f.key) && d[f.key]).map((f) => fact(r, f)),
      ...(x.table && !x.previous && r.schedules?.[x.table.key]?.length ? x.table.totals(r.schedules[x.table.key]).map(([k, t]): [string, string] => [k, t.replace(/^Rs\. /, "₹ ")]) : []),
    ]),
    ...(risk && !sections.some((x) => x.fields.some((f) => FACT_KEYS.has(f.key) && d[f.key])) && risk !== product && risk !== d.cover_type ? [["Cover for", risk] as [string, string]] : []),
  ];
  const cells = known.filter(([, x]) => String(x ?? "").trim()).map(([k, x]): Cell[] => [{ text: k, color: "#6b7789" }, { text: String(x), bold: true }]);
  if (cells.length % 2) cells.push([{ text: " " }, { text: " " }]);
  s.table(Array.from({ length: cells.length / 2 }, (_, i) => ({ cells: [...cells[2 * i], ...cells[2 * i + 1]] })), [17, 33, 17, 33], { border: "#e7edf4", pad: [6, 10], size: 11 });
  s.gap(12);

  const tint = (q: QuoteView) => (q === approved ? "#e9f7ef" : q === best && !(approved && q === approved) ? "#fff7ef" : undefined);
  const label = (text: string, sub = false): Cell => ({ text, bold: true, bg: "#f2f5f9", color: sub ? "#47536a" : "#24344a" });
  const terms = quoteTermsFor(r.policyType), size = quotes.length > 4 ? 10 : 11;
  const row = (name: string, of: (q: QuoteView) => string | null | undefined, sub = false): TableRow[] =>
    quotes.some((q) => of(q)) ? [{ cells: [label(name, sub), ...quotes.map((q): Cell => ({ text: of(q) || "—", align: "center", bg: tint(q) }))] }] : [];
  const term = (key: string, sub = false) => {
    const t = terms.find((x) => x.key === key);
    return t ? row(t.label.replace(/ \(₹\)$/, ""), (q) => { const x = q.terms?.[key]; return !x || (t.kind === "money" && !n(x)) ? null : t.kind === "money" ? inr(x) : key === "ncb" || key === "copay" ? pct(x) : x; }, sub) : [];
  };
  // GST is printed as recorded: health and life of an individual carry none.
  const rate = (q: QuoteView) => (q.gst && q.netPremium ? Math.round((q.gst / q.netPremium) * 100) : 0), rates = new Set(quotes.filter((q) => q.gst != null).map(rate)), gst = rates.size === 1 && [...rates][0] > 0 ? `GST (${[...rates][0]}%)` : "GST";
  const covers = coversOf(r, quotes);
  s.table([
    { head: true, cells: [{ text: `${quotes.length} option${quotes.length === 1 ? "" : "s"} compared`.toUpperCase(), bold: true, bg: DARK, color: "#ffffff" }, ...quotes.map((q): Cell => ({
      text: [{ t: q.insurer.toUpperCase(), b: true }, ...(q.plan ? [{ t: `\n${q.plan.toUpperCase()}`, b: false, size: 9.5 }] : [])], bold: true, color: "#ffffff", align: "center", size: size + 0.5, bg: q === approved ? "#16874e" : q === best ? "#e9531e" : BLUE,
      ...(q === approved ? { under: { t: "CLIENT APPROVED", c: "#ffffff", size: 8 } } : q === best ? { under: { t: "RECOMMENDED", c: "#ffffff", size: 8 } } : {}),
    }))] },
    ...row(si, (q) => { const x = n(q.terms?.idv) || q.sumInsured || (motor ? n(d.idv) : r.sumInsured); return x ? inr(x) : null; }),
    ...terms.filter((t) => t.key !== "idv" && !PARTS.includes(t.key)).flatMap((t) => term(t.key)),
    ...PARTS.flatMap((k) => term(k, true)),
    ...row("Net premium", (q) => (q.netPremium ? inr(q.netPremium) : null), true),
    ...row(gst, (q) => (q.gst ? inr(q.gst) : null), true),
    { cells: [{ text: "TOTAL PREMIUM", bold: true, bg: "#24344a", color: "#ffffff", size: size + 1 }, ...quotes.map((q): Cell => ({ text: inr(q.premium), bold: true, align: "center", bg: "#fffbe6", size: size + 2, ...(q === lowest && quotes.length > 1 ? { under: { t: "LOWEST", c: "#16874e", size: 8.5 } } : {}) }))] },
    ...(covers.length ? [{ cells: [{ text: "COVERS INCLUDED", bold: true, bg: "#e9eef5", color: "#47536a", size: 9.5, span: quotes.length + 1 }] }] : []),
    ...covers.map((c): TableRow => ({ cells: [label(c), ...quotes.map((q): Cell => { if (!q.covers.length) return { text: "—", align: "center", bg: tint(q) }; const on = q.covers.includes(c); return { text: on ? "✓ Covered" : "✗ Not covered", bold: true, color: on ? "#16874e" : "#c0342a", align: "center", bg: tint(q) }; })] })),
    ...row("Remarks", (q) => q.notes),
  ], [26, ...quotes.map(() => 74 / quotes.length)], { border: LINE, pad: [6, 8], size });

  const note = { size: 11, color: "#47536a", lead: 1.55 }, about = (q: QuoteView) => `${q.insurer}${q.plan ? ` — ${q.plan}` : ""} at `;
  s.gap(4);
  s.gap(8);
  s.box([{ t: "Our recommendation: ", b: true }, about(best), { t: inr(best.premium), b: true }, best.notes ? `. ${best.notes.replace(/\.$/, "")}.` : "."], note, { bg: "#fff7f2", border: "#f6c9b0", pad: [9, 12] });
  if (approved) { s.gap(8); s.box([{ t: "Approved by you: ", b: true }, about(approved), { t: inr(approved.premium), b: true }, "."], note, { bg: "#eefaf3", border: "#b8e2c9", pad: [9, 12] }); }
  if (r.clientNote) { s.gap(8); s.box(r.clientNote, note, { bg: "#f7f9fc", border: "#e3e7ee", pad: [9, 12] }); }
  s.gap(10);
  s.box(`${r.validTill ? `THIS QUOTATION IS VALID TILL ${dmy(r.validTill)}` : `QUOTATION VALID FOR ${VALID_DAYS} DAYS`}  ·  PREMIUMS INCLUDE GST WHERE IT APPLIES`, { size: 11, bold: true, align: "center" }, { bg: "#fff6c2", border: "#e4d477", pad: [6, 8] });
  s.gap(12);
  s.text("Premiums are as quoted by the insurers and are subject to their underwriting, the proposal form and any medical check they ask for. Cover begins only after the insurer receives the premium and issues the policy. Please read the policy wording for the full terms, exclusions and waiting periods.", { size: 9.5, color: "#6b7789", lead: 1.6 });
  foot(s, firm, today);
  return s.done();
}

/** What the client gets: an RFQ for a vehicle has a page of its own, as WCA's does. */
export const quotationPdf = (v: DocInput): Promise<Buffer> => (v.rfq.policyType === "motor" && !v.rfq.direct ? motorDocument(v) : quotationDocument(v));
