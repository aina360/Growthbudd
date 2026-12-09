/**
 * The words on a lead row — pure, so they are tested without rendering.
 * A null is not a zero: a lead with no amount reads "—", never ₹0. Follow-up
 * days are India days: a follow-up is overdue only once its day has ended in
 * India, whatever the phone's own time zone.
 */

import { inr, parseDate } from "../../lib/format";
import { LEAD_STAGE_TAG, leadSourceLabel, stageMeta, type Lead } from "./api";
import { leadAmountValue } from "./normalize";

const IST_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Days since 1970 on India's calendar. */
const istDayNumber = (ms: number) => Math.floor((ms + IST_MS) / DAY_MS);

/** The intended amount (else the expected business) in Indian format; "—" when none. */
export function leadAmountLabel(lead: Pick<Lead, "intendedAmount" | "expectedBusinessAmount">): string {
  const n = leadAmountValue(lead);
  return n == null ? "—" : inr(n);
}

/** The pill: the call-loop outcome when there is one ("Call back later"), else the column. */
export function leadStagePill(stage: string | null | undefined): string {
  const tag = stage ? LEAD_STAGE_TAG[stage] : undefined;
  return tag ?? stageMeta(stage)?.label ?? (stage ? stage.replace(/_/g, " ") : "New");
}

/** Second line: phone · source · RM. */
export function leadSubLine(lead: Pick<Lead, "phone" | "source" | "ownerName">): string {
  return [
    (typeof lead.phone === "string" ? lead.phone.trim() : "") || null,
    lead.source ? leadSourceLabel(lead.source) : null,
    lead.ownerName ? `RM ${lead.ownerName}` : null,
  ].filter(Boolean).join(" · ");
}

export interface FollowUpState {
  /** "Today", "Tomorrow", "Yesterday", "3 Dec", or "3 Dec 2027" outside this year. */
  label: string;
  /** Its India day has ended. */
  overdue: boolean;
  today: boolean;
}

/** The next follow-up as the row shows it; null when none is set or the lead is converted. */
export function leadFollowUp(lead: Pick<Lead, "nextFollowUpAt" | "convertedAt">, now: number = Date.now()): FollowUpState | null {
  if (lead.convertedAt) return null;
  const d = parseDate(lead.nextFollowUpAt);
  if (!d) return null;
  const day = istDayNumber(d.getTime());
  const today = istDayNumber(now);
  const diff = day - today;
  let label: string;
  if (diff === 0) label = "Today";
  else if (diff === 1) label = "Tomorrow";
  else if (diff === -1) label = "Yesterday";
  else {
    const ist = new Date(day * DAY_MS);
    const sameYear = ist.getUTCFullYear() === new Date(today * DAY_MS).getUTCFullYear();
    label = `${ist.getUTCDate()} ${MONTHS[ist.getUTCMonth()]}${sameYear ? "" : ` ${ist.getUTCFullYear()}`}`;
  }
  return { label, overdue: diff < 0, today: diff === 0 };
}

/** What a screen reader says for the row. */
export function leadA11yLabel(lead: Lead, now: number = Date.now()): string {
  const fu = leadFollowUp(lead, now);
  return [
    lead.name || "Lead",
    leadStagePill(lead.stage),
    `Intended ${leadAmountLabel(lead)}`,
    leadSubLine(lead) || null,
    fu ? `Follow-up ${fu.overdue ? `overdue, ${fu.label}` : fu.label}` : null,
  ].filter(Boolean).join(", ");
}
