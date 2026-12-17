/**
 * Reading AMFI's NFO pages (portal.amfiindia.com/nfo.aspx). PURE — the fetch
 * and the upsert are in nfo-feed.ts. AMFI publishes no NFO file, only these
 * pages: the list names each open offer and links nfo.aspx?intId=<id>; each
 * detail page is a two-column table (label | value).
 */

export const NFO_BASE = "https://portal.amfiindia.com/nfo.aspx";

export type NfoRecord = {
  amfiId: string;
  amcName: string | null;
  schemeName: string;
  objective: string | null;
  schemeType: string | null;
  schemeCategory: string | null;
  opensOn: string | null;
  closesOn: string | null;
  offerPrice: string | null;
  minAmount: string | null;
  website: string | null;
  sidUrl: string | null;
};

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " ", apos: "'" };
const decode = (s: string) => s.replace(/&(#?\w+);/g, (m, e) => ENT[e] ?? (e.startsWith("#") ? String.fromCharCode(Number(e.slice(1))) : m));
const text = (html: string) => decode(html.replace(/<[^>]+>/g, " ")).replace(/[\s\u00a0\ufffd]+/g, " ").trim();

/** The NFO ids the list page links to. */
export function nfoIdsFromList(html: string): string[] {
  return [...new Set([...html.matchAll(/nfo\.aspx\?intId=(\d+)/gi)].map((m) => m[1]))];
}

const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

/** "28-Dec-2026" → "2026-12-28"; anything else → null. */
export function nfoDate(s: string | null | undefined): string | null {
  const m = String(s ?? "").match(/(\d{1,2})[-\s/]([A-Za-z]{3})[A-Za-z]*[-\s/](\d{4})/);
  if (!m) return null;
  const mm = MONTHS[m[2].toLowerCase()];
  return mm ? `${m[3]}-${mm}-${m[1].padStart(2, "0")}` : null;
}

/** One detail page → a record, or null when it does not carry a scheme name. */
export function parseNfoDetail(amfiId: string, html: string): NfoRecord | null {
  // The details table (id …dtvNFO) — the page nests it inside layout tables.
  const at = html.search(/id="[^"]*dtvNFO"/i);
  const table = at >= 0 ? html.slice(at, html.indexOf("</table>", at) + 8) : html;
  const fields = new Map<string, string>();
  for (const row of table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => text(c[1]));
    if (cells.length >= 2 && cells[0] && cells[0].length < 60) fields.set(cells[0].toLowerCase(), cells[1]);
  }
  const get = (label: string) => {
    const v = fields.get(label.toLowerCase());
    return v && v !== "-" ? v : null;
  };
  const name = get("Scheme Name");
  if (!name) return null;
  const sidHref = html.match(/id="[^"]*lnkSchemeDoc"[^>]*href="([^"]+)"/i)?.[1]
    ?? html.match(/href="([^"]*spages\/[^"]+\.pdf)"/i)?.[1] ?? null;
  let sid: string | null = null;
  try { sid = sidHref ? new URL(sidHref, NFO_BASE).toString() : null; } catch { sid = null; }
  const web = get("For Further Details Please Visit Website");
  return {
    amfiId,
    amcName: get("Mutual Fund"),
    schemeName: name,
    objective: get("Objective of Scheme"),
    schemeType: get("Scheme Type"),
    schemeCategory: get("Scheme Category"),
    opensOn: nfoDate(get("New Fund Launch Date")),
    closesOn: nfoDate(get("New Fund Offer Closure Date")),
    offerPrice: get("Offer Price (Rs.)"),
    minAmount: get("Minimum Subscription Amount"),
    website: web && /^https?:\/\//i.test(web) ? web : null,
    sidUrl: sid && /^https?:\/\//i.test(sid) ? sid : null,
  };
}

/** Open on `today` (India date): closes today or later, or no close date known. */
export function nfoOpen(r: { closesOn: string | null }, today: string): boolean {
  return !r.closesOn || r.closesOn >= today;
}

/** What a proposal line keeps of an NFO (refreshed from nfo_schemes on save). */
export type NfoInfo = {
  amfiId: string;
  opensOn: string | null;
  closesOn: string | null;
  offerPrice: string | null;
  minAmount: string | null;
  schemeType: string | null;
  sidUrl: string | null;
};

/** Today in India, YYYY-MM-DD. */
export function indiaToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export const nfoDay = (d: string) => {
  const [y, m, dd] = d.split("-");
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1];
  return mon ? `${Number(dd)} ${mon} ${y}` : d;
};

/** "New fund offer, open till 28 Dec 2026 · offer price Rs. 10/- per unit · minimum Rs. 100 …" */
export function nfoText(n: NfoInfo | null | undefined, today = indiaToday()): string | null {
  if (!n) return null;
  const head = n.closesOn
    ? n.closesOn < today ? `New fund offer, closed on ${nfoDay(n.closesOn)}` : `New fund offer, open till ${nfoDay(n.closesOn)}`
    : "New fund offer";
  const price = n.offerPrice && /^\d+(\.\d+)?$/.test(n.offerPrice.trim()) ? `₹${n.offerPrice.trim()} per unit` : n.offerPrice;
  return [head, price ? `offer price ${price}` : null, n.minAmount ? `minimum ${n.minAmount}` : null]
    .filter(Boolean).join(" · ");
}

/** A line's NFO whose offer has closed (India date). */
export function nfoClosed(n: NfoInfo | null | undefined, today = indiaToday()): boolean {
  return !!n?.closesOn && n.closesOn < today;
}
