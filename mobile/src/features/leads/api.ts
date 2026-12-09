/**
 * Leads data layer. GET /api/leads (full web filter/sort set) + the bundled
 * GET /api/leads/[id]/full for the detail. Mutations: stage change, log activity,
 * convert-to-client, edit (via the form engine's PATCH), delete.
 */

import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import { queuedPost } from "../../lib/offlineQueue";
import type { Tone } from "../../theme";
import { normalizeLead, normalizeLeadFull, normalizeLeadPage } from "./normalize";

export interface Lead {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  pan: string | null;
  city: string | null;
  source: string | null;
  stage: string | null;
  pipelineStage: string | null;
  score: string | number | null;
  leadScore: number | null;
  scoreBand: string | null;
  intendedAmount: string | null;
  expectedBusinessAmount: string | null;
  aumPotential?: string | null;
  leadType: string | null;
  ownerId?: string | null;
  ownerName?: string | null;
  lastContactAt: string | null;
  nextFollowUpAt: string | null;
  followUpNotes?: string | null;
  convertedInvestorId: string | null;
  convertedAt: string | null;
  lostReason: string | null;
  notes: string | null;
  interestProducts?: string[] | null;
  tags?: string[] | null;
  createdAt?: string | null;
  [key: string]: any;
}

export interface LeadFilters {
  q?: string;
  /** Comma-joined multi-selects. */
  stage?: string;
  source?: string;
  owner?: string;
  created_from?: string;
  created_to?: string;
  sort?: "score" | "recent";
  dir?: "asc" | "desc";
  /** Quick-filter flags ("1" when on). */
  mine?: string;
  unassigned?: string;
  hot?: string;
  stuck?: string;
  followup_today?: string;
  followup_overdue?: string;
  new_week?: string;
}

/** The query string GET /api/leads reads, from the screen's filters. */
function leadParams(filters: LeadFilters) {
  return {
    q: filters.q || undefined,
    stage: filters.stage || undefined,
    source: filters.source || undefined,
    owner: filters.owner || undefined,
    created_from: filters.created_from || undefined,
    created_to: filters.created_to || undefined,
    sort: filters.sort || undefined,
    dir: filters.dir || undefined,
    mine: filters.mine || undefined,
    unassigned: filters.unassigned || undefined,
    hot: filters.hot || undefined,
    stuck: filters.stuck || undefined,
    followup_today: filters.followup_today || undefined,
    followup_overdue: filters.followup_overdue || undefined,
    new_week: filters.new_week || undefined,
  };
}

interface LeadPage { leads: Lead[]; total: number; page?: number; limit?: number }

/** The most one request may ask for (the server's cap): the board loads this many. */
export const LEAD_BOARD_CAP = 400;
export const LEAD_PAGE_SIZE = 50;

/** One capped read — the Board view (a column board cannot page). */
export function useLeads(filters: LeadFilters, opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["leads", "board", filters],
    enabled: opts.enabled ?? true,
    queryFn: () => api.get<unknown>("/api/leads", { ...leadParams(filters), limit: LEAD_BOARD_CAP }).then(normalizeLeadPage),
  });
}

/** The List view: page after page, as the list scrolls (GET /api/leads ?page&limit). */
export function useLeadsPaged(filters: LeadFilters, opts: { enabled?: boolean } = {}) {
  return useInfiniteQuery({
    queryKey: ["leads", "list", filters],
    enabled: opts.enabled ?? true,
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.get<unknown>("/api/leads", { ...leadParams(filters), page: pageParam, limit: LEAD_PAGE_SIZE }).then(normalizeLeadPage),
    getNextPageParam: (last, all, lastParam) => nextLeadPage(last, all, lastParam),
  });
}

/** The page after this one, or undefined once every lead the total counts is in (or a page came back empty). */
export function nextLeadPage(last: LeadPage, all: LeadPage[], lastParam: number): number | undefined {
  if (!last?.leads?.length) return undefined;
  const loaded = all.reduce((n, p) => n + (p?.leads?.length ?? 0), 0);
  return loaded < (last.total ?? 0) ? lastParam + 1 : undefined;
}

/** The pages as one list. A lead can shift between pages while they load (the
 *  order is by score), so a repeat is dropped rather than drawn twice. */
export function flattenLeads(data?: { pages: LeadPage[] }): { leads: Lead[]; total: number } {
  if (!data?.pages?.length) return { leads: [], total: 0 };
  const seen = new Set<string>();
  const leads: Lead[] = [];
  for (const p of data.pages) for (const l of p?.leads ?? []) if (l?.id && !seen.has(l.id)) { seen.add(l.id); leads.push(l); }
  return { leads, total: data.pages[data.pages.length - 1]?.total ?? data.pages[0]?.total ?? 0 };
}

export function useLead(id?: string) {
  return useQuery({ queryKey: ["lead", id], enabled: !!id, queryFn: () => api.get<unknown>(`/api/leads/${id}`).then(normalizeLead) });
}

/** The bundled detail payload (lead + owner + tasks + comms + risk + proposal + stats). */
export function useLeadFull(id?: string) {
  return useQuery({
    queryKey: ["lead-full", id],
    enabled: !!id,
    queryFn: () => api.get<unknown>(`/api/leads/${id}/full`).then(normalizeLeadFull),
    staleTime: 20_000,
  });
}

function invalidateLead(qc: ReturnType<typeof useQueryClient>, id: string) {
  qc.invalidateQueries({ queryKey: ["lead-full", id] });
  qc.invalidateQueries({ queryKey: ["lead", id] });
  qc.invalidateQueries({ queryKey: ["leads"] });
  qc.invalidateQueries({ queryKey: ["record-notes", "lead", id] });
}

export function useLogActivity(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { note: string; activityType: string; nextFollowUpAt?: string }) => queuedPost(`/api/leads/${id}/notes`, v, "Lead note"),
    onSuccess: () => invalidateLead(qc, id),
  });
}

export function useConvertLead(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { pan?: string; segmentTag?: string; investorCategory?: string; notes?: string }) =>
      api.post<{ investorId: string; alreadyConverted?: boolean }>(`/api/leads/${id}/convert`, v),
    onSuccess: () => invalidateLead(qc, id),
  });
}

export function useDeleteLead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/api/leads/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["leads"] }),
  });
}

// ── Stages: the CRM's Leads pipeline (src/lib/leads/stages.ts LEAD_PIPELINE) ──
// Seven columns. The call-loop stages (call back later / not connected / contact
// in future) live in Contacted and show as a TAG, and a tentative meeting lives
// in Meeting Scheduled — exactly as on the web board. Legacy values fold in:
// the web adds every LEAD_STAGE_ALIASES value (lib/leads/normalize) that folds
// onto a member, so "proposal_shared" sits in Proposal Sent and
// "risk_profiled" in Meeting Done there too — without them such a lead got a
// stray column of its own here and slipped past the stage filter.
export interface LeadColumn { key: string; label: string; tone: Tone; members: readonly string[] }
export const LEAD_STAGES: LeadColumn[] = [
  { key: "new", label: "New", tone: "info", members: ["new"] },
  { key: "call_done", label: "Contacted", tone: "info",
    members: ["call_done", "call_back_later", "call_not_connected", "contact_in_future", "contacted", "first_call_pending", "follow_up"] },
  { key: "meeting_scheduled", label: "Meeting Scheduled", tone: "warning",
    members: ["meeting_scheduled", "meeting_pending", "appointment_scheduled", "qualified"] },
  { key: "meeting_done", label: "Meeting Done", tone: "violet", members: ["meeting_done", "risk_profile_sent", "risk_profiled"] },
  { key: "proposal_sent", label: "Proposal Sent", tone: "violet", members: ["proposal_sent", "proposal_shared", "proposal_drafted"] },
  { key: "won_lead", label: "Won", tone: "success", members: ["won_lead", "converted", "post_meeting_qualified", "proposal_approved"] },
  { key: "not_qualified", label: "Lost", tone: "danger", members: ["not_qualified", "lost", "not_interested", "cold"] },
];

/** The web's lead sources (lib/leads/sources LEAD_SOURCE_OPTIONS), in its order. */
export const LEAD_SOURCE_OPTIONS: { value: string; label: string }[] = [
  { value: "referral", label: "Client Referral" },
  { value: "website", label: "Website" },
  { value: "social_media", label: "Social Media" },
  { value: "webinar", label: "Webinar" },
  { value: "seminar", label: "Seminar" },
  { value: "walk_in", label: "Walk-in" },
  { value: "google", label: "Google" },
  { value: "cold_call", label: "Cold Call" },
  { value: "manual", label: "Manual entry" },
  { value: "other", label: "Other" },
];
/** A source as the web reads it (leadSourceLabel): "existing_client" is a Client Referral. */
export function leadSourceLabel(source?: string | null): string {
  if (!source) return "—";
  const s = source === "existing_client" ? "referral" : source;
  const hit = LEAD_SOURCE_OPTIONS.find((o) => o.value === s);
  if (hit) return hit.label;
  const words = s.replace(/_/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "—";
}

/** The outcome a loop stage stands for, shown as a tag (web LEAD_STAGE_TAG). */
export const LEAD_STAGE_TAG: Record<string, string> = {
  call_back_later: "Call back later",
  call_not_connected: "Call not connected",
  contact_in_future: "Contact in future",
  follow_up: "Contact in future",
  meeting_pending: "Meeting pending",
};

const COLUMN_OF = new Map<string, string>(LEAD_STAGES.flatMap((c) => c.members.map((m) => [m, c.key] as const)));
/** The column a stored stage sits in ("new" when unset). */
export const canonicalStage = (s?: string | null): string => (s ? COLUMN_OF.get(s) ?? s : "new");
export const stageMeta = (s?: string | null) => LEAD_STAGES.find((x) => x.key === canonicalStage(s));
/** "Contacted · Call back later" for a loop stage, the column name otherwise. */
export function stageDisplay(s?: string | null): string {
  const col = stageMeta(s);
  const tag = s ? LEAD_STAGE_TAG[s] : undefined;
  return col ? (tag ? `${col.label} · ${tag}` : col.label) : (s ?? "New").replace(/_/g, " ");
}
/** A column filter sends every stored value in the column (the API filters on raw stage). */
export const stageFilterValues = (columnKeys: string[]): string[] =>
  columnKeys.flatMap((k) => LEAD_STAGES.find((c) => c.key === k)?.members ?? [k]);

const STAGE_INDEX = new Map(LEAD_STAGES.map((s, i) => [s.key, i]));

/** Group leads into the board's seven columns, in pipeline order. */
export function groupByStage(leads: Lead[]): { key: string; label: string; tone: Tone; leads: Lead[] }[] {
  const buckets = new Map<string, Lead[]>();
  for (const s of LEAD_STAGES) buckets.set(s.key, []);
  for (const l of leads) {
    const k = canonicalStage(l.stage);
    (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(l);
  }
  return Array.from(buckets.entries())
    .map(([key, ls]) => ({ key, label: stageMeta(key)?.label ?? key, tone: stageMeta(key)?.tone ?? "neutral", leads: ls }))
    .sort((a, b) => (STAGE_INDEX.get(a.key) ?? 99) - (STAGE_INDEX.get(b.key) ?? 99));
}

/** Client-side search fallback (name/phone/email/city/RM). The server's search
 *  also matches the owner's name, so this must too — or searching an RM's name
 *  fetched their leads and then hid every one of them. */
export function filterLeads(leads: Lead[], q: string): Lead[] {
  const s = String(q ?? "").trim().toLowerCase();
  if (!s) return leads;
  return leads.filter((l) => `${l.name ?? ""} ${l.phone ?? ""} ${l.email ?? ""} ${l.city ?? ""} ${l.ownerName ?? ""}`.toLowerCase().includes(s));
}
