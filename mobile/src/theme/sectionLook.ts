/**
 * One rule for how a section heading looks across the app: an icon in a
 * tinted circle, the colour chosen by what the section is about — money green,
 * dates and contact blue, people violet, compliance in the firm's colour,
 * warnings amber/red. A screen can still pass its own icon / tone; anything it
 * leaves out comes from here, so every form and detail card matches without
 * each screen deciding.
 */
import type { Tone } from "./index";

type Icon = string;

const ICON_TONE: Record<string, Tone> = {
  "dollar-sign": "success", "credit-card": "success", "pie-chart": "success", "trending-up": "success", repeat: "success", layers: "success", target: "success", "shopping-bag": "success", briefcase: "success",
  calendar: "info", clock: "info", phone: "info", "message-circle": "info", mail: "info", "map-pin": "info", globe: "info", list: "info", database: "info",
  users: "violet", user: "violet", "user-plus": "violet", "share-2": "violet", tag: "violet", gift: "violet", map: "violet", compass: "violet", "edit-3": "violet", "file-text": "violet",
  shield: "brand", "check-circle": "brand", "check-square": "brand", zap: "brand", grid: "brand", award: "brand", paperclip: "brand",
  "alert-triangle": "danger", "alert-circle": "danger",
  activity: "warning", heart: "warning", "life-buoy": "warning", sliders: "warning",
};

/** Words in a section's title → the icon that says it. First match wins. */
const TITLE_ICON: Array<[RegExp, Icon]> = [
  [/contact|phone|call|communicat/, "phone"],
  [/address|mailing|overseas|location/, "map-pin"],
  [/nomin|guardian|karta|holder|joint|family|referral|attendee|who|team|invite|client|investor/, "users"],
  [/bank|deposit|amount|money|financ|worth|earning|deduction|salary|pay|premium|business/, "dollar-sign"],
  [/tax|kyc|complian|sebi|regulat|classif|identity|consent|entity|licen/, "shield"],
  [/status|lifecycle|pipeline|qualif|follow/, "activity"],
  [/date|when|schedule|meeting|review|horizon|time/, "calendar"],
  [/goal|assumption|target/, "target"],
  [/source|attribution|lead/, "compass"],
  [/document|attach|file/, "paperclip"],
  [/note|remark|description/, "edit-3"],
  [/task|request|work/, "check-square"],
  [/risk|alert|complaint/, "alert-triangle"],
];

const FALLBACK: Tone[] = ["brand", "info", "violet", "success", "warning"];

export function sectionLook(title?: string, icon?: string, tone?: Tone): { icon: Icon; tone: Tone } {
  const t = (title ?? "").toLowerCase();
  const ic = icon ?? TITLE_ICON.find(([re]) => re.test(t))?.[1] ?? "edit-3";
  if (tone) return { icon: ic, tone };
  const byIcon = ICON_TONE[ic];
  if (byIcon) return { icon: ic, tone: byIcon };
  let h = 0;
  for (const c of t) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return { icon: ic, tone: FALLBACK[h % FALLBACK.length] };
}
