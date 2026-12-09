/**
 * Client birthdays — the web header's cake (BirthdayBell). Same endpoint, same
 * buckets: Today, Tomorrow, Past (last 30 days). Firm-wide for owners / branch
 * heads, own book for everyone else (decided by the server).
 */
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { arr } from "../../lib/format";

export interface BirthdayItem { id: string; name: string; dob: string | null; turning: number | null; waPhone: string | null }
export type BirthdayBucket = "today" | "tomorrow" | "past";
export interface Birthdays { today: BirthdayItem[]; tomorrow: BirthdayItem[]; past: BirthdayItem[] }

function item(r: any): BirthdayItem | null {
  if (!r || typeof r !== "object" || r.id == null) return null;
  const t = Number(r.turning);
  return {
    id: String(r.id),
    name: typeof r.name === "string" && r.name.trim() ? r.name : "Client",
    dob: typeof r.dob === "string" ? r.dob : null,
    turning: Number.isFinite(t) && t > 0 ? t : null,
    waPhone: typeof r.waPhone === "string" && r.waPhone ? r.waPhone : null,
  };
}

export function normalizeBirthdays(r: any): Birthdays {
  const list = (v: unknown) => arr(v).map(item).filter((x): x is BirthdayItem => !!x);
  return { today: list(r?.today), tomorrow: list(r?.tomorrow), past: list(r?.past) };
}

export function useBirthdays() {
  return useQuery({
    queryKey: ["birthdays"],
    queryFn: () => api.get<any>("/api/birthdays").then(normalizeBirthdays),
    staleTime: 10 * 60_000,
  });
}

/** The web's greeting, word for word. */
export function wishText(name: string): string {
  return `Dear ${name}, wishing you a very happy birthday! 🎂 May the year ahead bring you health, happiness and prosperity.`;
}

/** "15 Mar" from a date of birth, ignoring the year. */
export function birthdayLabel(dob: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dob ?? "");
  if (!m) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${Number(m[3])} ${months[Number(m[2]) - 1] ?? ""}`.trim();
}

/** The investment-anniversary greeting (moved here from Home's old "This week" list). */
export function anniversaryText(name: string | null, years: number | null): string {
  const first = (name ?? "").trim().split(/\s+/)[0] || "there";
  return `Dear ${first}, congratulations on ${years ?? ""} ${years === 1 ? "year" : "years"} of your investment journey with us! 🎊 Thank you for your continued trust.`;
}

type Tpl = { key: string; channel: string; name: string };
/** The firm's approved birthday template — WhatsApp first, else email. */
export function pickBirthdayTemplate(list: Tpl[] | undefined): Tpl | null {
  const bday = (list ?? []).filter((t) => /birth/i.test(`${t.key} ${t.name}`));
  return bday.find((t) => t.channel === "whatsapp") ?? bday.find((t) => t.channel === "email") ?? null;
}
