/**
 * Investors data layer. Infinite-scroll list (GET /api/investors) + single
 * record (GET /api/investors/[id]) + KPI strip (GET /api/investors/kpis) +
 * delete. Same endpoints + full web filter/sort param set (q, segment, category,
 * tier, kyc, status, rm, created_from/to, sort, dir, page, limit).
 */

import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";

export interface Investor {
  id: string;
  name: string;
  pan: string | null;
  phone: string | null;
  email: string | null;
  segmentTag: string | null;
  clientCategory: string | null;
  status: string | null;
  kycStatus: string | null;
  serviceTier: string | null;
  healthBand: string | null;
  healthScore: number | null;
  aum: string | null;
  activeSipAmount: string | null;
  rmId: string | null;
  nomineeName?: string | null;
  lastTransactionAt?: string | null;
  nextReviewAt?: string | null;
  city?: string | null;
  updatedAt?: string | null;
  // The row carries ~110 fields; the detail screen reads more off `any`.
  [key: string]: any;
}

interface ListResponse {
  rows: Investor[];
  total: number;
  page: number;
  limit: number;
}

const PAGE_SIZE = 30;

export interface InvestorFilters {
  q?: string;
  /** Comma-joined multi-selects, matching the web FilterBar. */
  segment?: string;
  category?: string;
  tier?: string;
  kyc?: string;
  status?: string;
  rm?: string;
  created_from?: string;
  created_to?: string;
  sort?: string; // aum | created | name | sip | health | review
  dir?: "asc" | "desc";
  /** "1" — the list's default view: a client who left (Closed / Exited) is
   *  kept, not deleted, and stays out of the list until shown (web
   *  /dashboard/investors: hidden unless a status is picked, a name is
   *  searched, or "show" is tapped). */
  live?: string;
  /** A Clients KPI tile's filter (tier_a / reviews_due / kyc_expiring /
   *  no_nominee / dormant) — the server's quick-filter of the same name. */
  quick?: string;
}

export function useInvestors(filters: InvestorFilters) {
  return useInfiniteQuery({
    queryKey: ["investors", filters],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api.get<ListResponse>("/api/investors", {
        q: filters.q || undefined,
        segment: filters.segment || undefined,
        category: filters.category || undefined,
        tier: filters.tier || undefined,
        kyc: filters.kyc || undefined,
        status: filters.status || undefined,
        rm: filters.rm || undefined,
        created_from: filters.created_from || undefined,
        created_to: filters.created_to || undefined,
        sort: filters.sort || undefined,
        dir: filters.dir || undefined,
        live: filters.live || undefined,
        ...(filters.quick ? { [filters.quick]: "1" } : {}),
        page: pageParam,
        limit: PAGE_SIZE,
      }),
    getNextPageParam: (last, all) => {
      const loaded = all.reduce((n, p) => n + (p.rows?.length ?? 0), 0);
      // A page that came back empty ends the list, whatever the total says.
      if (!last.rows?.length) return undefined;
      return loaded < Number(last.total ?? 0) ? Number(last.page ?? 0) + 1 : undefined;
    },
  });
}

/**
 * The Clients board (?view=kanban): one window of up to 300, each row carrying
 * its onboarding stage and source lead. A server without the board support
 * returns plain rows — they read as Active Client and can't move.
 */
export function useInvestorBoard(filters: InvestorFilters, enabled: boolean) {
  return useQuery({
    queryKey: ["investors", "board", filters],
    enabled,
    queryFn: () =>
      api.get<ListResponse>("/api/investors", {
        view: "kanban",
        q: filters.q || undefined,
        segment: filters.segment || undefined,
        category: filters.category || undefined,
        tier: filters.tier || undefined,
        kyc: filters.kyc || undefined,
        status: filters.status || undefined,
        rm: filters.rm || undefined,
        created_from: filters.created_from || undefined,
        created_to: filters.created_to || undefined,
        sort: filters.sort || undefined,
        dir: filters.dir || undefined,
        live: filters.live || undefined,
        ...(filters.quick ? { [filters.quick]: "1" } : {}),
        limit: 200,
      }),
  });
}

/** How many clients have left (Closed / Exited) — the list's "N exited clients
 *  are hidden — show" line. The status filter "closed" counts exited too. */
export function useExitedCount(enabled: boolean) {
  return useQuery({
    queryKey: ["investors", "exited-count"],
    enabled,
    staleTime: 60_000,
    queryFn: () => api.get<ListResponse>("/api/investors", { status: "closed", limit: 1 }).then((r) => Number(r.total ?? 0)),
  });
}

/** Move a converted client to another onboarding stage — the web board's drop. */
export function useMoveClientStage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ leadId, toStageKey }: { leadId: string; toStageKey: string }) =>
      api.post(`/api/leads/${leadId}/blueprint/advance`, {
        toStageKey,
        remarks: "Manual stage change via the Clients board (mobile).",
        // A board move is an explicit override, as on the web.
        force: true,
      }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["investors"] });
      qc.invalidateQueries({ queryKey: ["lead-full"] });
    },
  });
}

/** Flatten infinite-query pages into one row array + the reported total. */
export function flattenInvestors(data?: { pages: ListResponse[] }): { rows: Investor[]; total: number } {
  if (!data) return { rows: [], total: 0 };
  // A row without an id cannot be keyed or opened — never rendered.
  // A client that moved between pages while scrolling is listed once.
  const seen = new Set<string>();
  const rows = data.pages
    .flatMap((p) => (Array.isArray(p?.rows) ? p.rows : []))
    .filter((r) => r && r.id && !seen.has(r.id) && !!seen.add(r.id));
  return { rows, total: Number(data.pages[0]?.total ?? 0) || 0 };
}

export interface InvestorKpis {
  totalActive: number;
  totalAll: number;
  totalAum: number;
  sipBook: number;
  tierA: number;
  tierAPct: number;
  reviewsDue: number;
  kycExpiring: number;
  nomineeMissing: number;
  dormant: number;
}

export function useInvestorKpis() {
  return useQuery({
    queryKey: ["investor-kpis"],
    queryFn: () => api.get<InvestorKpis>("/api/investors/kpis"),
    staleTime: 60_000,
  });
}

export function useInvestor(id?: string) {
  return useQuery({
    queryKey: ["investor", id],
    enabled: !!id,
    queryFn: () => api.get<Investor>(`/api/investors/${id}`),
  });
}

/** The complete client-360 payload (GET /api/investors/[id]/full). */
export function useInvestorFull(id?: string) {
  return useQuery({
    queryKey: ["investor-full", id],
    enabled: !!id,
    queryFn: () => api.get<any>(`/api/investors/${id}/full`),
    staleTime: 30_000,
  });
}

/**
 * Record a client's communication consent (POST /api/comms/consent).
 *
 * This is the RM asserting a real-world opt-in the client gave them verbally or
 * in writing — and it's what the comms pipeline checks before every send, so a
 * client with no consent silently gets `skipped_*` instead of a message. The
 * person who can capture it is the one sitting in front of the client.
 */
export function useSetConsent(investorId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { channel: "whatsapp" | "email" | "sms" | "call"; scope: "transactional" | "marketing" | "all"; status: "granted" | "revoked" }) =>
      api.post("/api/comms/consent", { investorId, ...v }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["investor-full", investorId] }),
  });
}

export function useVerifyContact(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { channel: "email" | "phone"; verified: boolean }) =>
      api.post(`/api/investors/${id}/verify-contact`, v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["investor-full", id] }),
  });
}

export function useSetReviewCadence(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { reviewFrequency: string; reviewFrequencyDays?: number | null }) =>
      api.patch(`/api/investors/${id}`, v),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["investor-full", id] });
      qc.invalidateQueries({ queryKey: ["investor", id] });
    },
  });
}

export function useSendStatement(id: string) {
  return useMutation({
    mutationFn: (channel: "email" | "whatsapp") =>
      api.post<{ ok?: boolean; waUrl?: string; message?: string }>(`/api/investors/${id}/statement/send`, { channel }),
  });
}

/** Template sends work for a client or a prospect — same shape, different route. */
export type CommSubject = "investor" | "lead";
const dispatchPath = (subject: CommSubject, id: string) =>
  subject === "lead" ? `/api/leads/${id}/dispatch` : `/api/investors/${id}/dispatch`;

export function useInvestorTemplates(id: string, enabled: boolean, subject: CommSubject = "investor") {
  return useQuery({
    queryKey: ["comm-templates", subject, id],
    enabled,
    queryFn: () => api.get<any>(dispatchPath(subject, id)),
    staleTime: 60_000,
  });
}

export function useDispatchComm(id: string, subject: CommSubject = "investor") {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { channel: string; templateKey: string; variables?: Record<string, string> }) =>
      api.post(dispatchPath(subject, id), v),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [subject === "lead" ? "lead-full" : "investor-full", id] });
      qc.invalidateQueries({ queryKey: ["activity-timeline"] });
    },
  });
}

/** A client's lifecycle status, as the CRM's client page sets it:
 *  - Exited ("Mark as exited" / "Reactivate", 2026-10-15): no business, not
 *    deleted — new money from the registrar makes them Active again.
 *  - Inactive ("Mark inactive", 2026-10-19): live SIPs are stopped and pending
 *    orders cancelled; the answer carries `demise: { sipsStopped, ordersCancelled }`.
 *    Back to Active, the stopped SIPs stay stopped. */
export function useSetClientStatus(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (status: "exited" | "inactive" | "active") => api.patch<any>(`/api/investors/${id}`, { status }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["investor-full", id] });
      qc.invalidateQueries({ queryKey: ["investor", id] });
      qc.invalidateQueries({ queryKey: ["investors"] });
      qc.invalidateQueries({ queryKey: ["investor-kpis"] });
    },
  });
}

export function useDeleteInvestor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/api/investors/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["investors"] });
      qc.invalidateQueries({ queryKey: ["investor-kpis"] });
    },
  });
}
