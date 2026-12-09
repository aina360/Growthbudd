/**
 * The Approvals inbox — task sign-offs, leave and expense claims waiting on
 * the viewer (GET /api/mobile/approvals). Deciding goes to each record's own
 * route, so the rules (never your own, reporting manager or a manager) stay
 * the server's.
 */
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import { arr } from "../../lib/format";

export type ApprovalKind = "task" | "leave" | "claim";
export interface ApprovalItem { kind: ApprovalKind; id: string; title: string; who: string | null; detail: string; amount?: number | null; at: string | null }

const LEAVE: Record<string, string> = { casual: "Casual", sick: "Sick", earned: "Earned", unpaid: "Unpaid", comp_off: "Comp-off", other: "Other" };
const day = (d?: string | null) => {
  if (!d) return "";
  const [y, m, dd] = d.split("-").map(Number);
  return new Date(y, m - 1, dd).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
};

/** One list from the three envelopes, oldest first within each kind. */
export function toApprovalItems(d: any): ApprovalItem[] {
  const tasks = arr<any>(d?.tasks).map((t): ApprovalItem => ({ kind: "task", id: t.id, title: t.title ?? "Task", who: t.who ?? null, detail: "Task sign-off", at: t.at ?? null }));
  const leave = arr<any>(d?.leave).map((l): ApprovalItem => {
    const range = l.from_date === l.to_date ? day(l.from_date) : `${day(l.from_date)} – ${day(l.to_date)}`;
    const n = Number(l.days);
    return {
      kind: "leave", id: l.id, title: `${LEAVE[l.leave_type] ?? "Leave"} leave`, who: l.who ?? null,
      detail: [range, l.duration === "half_day" ? "half day" : Number.isFinite(n) ? `${n} ${n === 1 ? "day" : "days"}` : null, l.reason].filter(Boolean).join(" · "),
      at: l.at ?? null,
    };
  });
  const claims = arr<any>(d?.claims).map((c): ApprovalItem => ({
    kind: "claim", id: c.id, title: String(c.category ?? "Claim").replace(/_/g, " ").replace(/^\w/, (x) => x.toUpperCase()), who: c.who ?? null,
    detail: [day(c.claim_date), c.description].filter(Boolean).join(" · "), amount: Number(c.amount), at: c.at ?? null,
  }));
  return [...claims, ...leave, ...tasks];
}

export function useApprovals(enabled = true) {
  return useQuery({
    queryKey: ["approvals"],
    enabled,
    queryFn: () => api.get<any>("/api/mobile/approvals"),
    select: (d) => ({ items: toApprovalItems(d), total: Number(d?.total) || 0 }),
    staleTime: 30_000,
  });
}

export function useDecide() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, id, approve }: { kind: ApprovalKind; id: string; approve: boolean }) => {
      if (kind === "task") return api.patch(`/api/tasks/${id}`, { approvalAction: approve ? "approve" : "reject" });
      if (kind === "leave") return api.patch(`/api/leave-applications/${id}`, { action: approve ? "approve" : "reject" });
      return api.patch(`/api/payroll/claims/${id}`, { action: approve ? "approve" : "reject" });
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["approvals"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
}
