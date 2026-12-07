"use client";

/**
 * "Advanced filter" button for a list page (flag advancedListFilter): opens
 * the condition builder — field · operator · value, AND / OR groups — and
 * puts the result in the URL as `?adv=` (lib/filter/list-filter).
 */

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { SlidersHorizontal, X } from "lucide-react";
import { FilterBuilder } from "@/components/filter/FilterBuilder";
import { Button } from "@/components/ui/Button";
import { countConditions, decodeAdv, encodeAdv } from "@/lib/filter/list-filter-codec";
import type { FilterAST } from "@/lib/filter/ast";

/** The builder's own group shape (its value prop). */
type Group = Parameters<typeof FilterBuilder>[0]["value"];
const emptyGroup = (): Group => ({ type: "group", op: "AND", children: [] });

export function AdvancedListFilter({ subject }: { subject: "investor" | "task" }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const current = decodeAdv(sp.get("adv")) as unknown as Group | null;
  const active = countConditions(current as unknown as FilterAST | null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Group>(() => (current && current.type === "group" ? current : emptyGroup()));

  function go(ast: Group | null) {
    const params = new URLSearchParams(sp.toString());
    if (ast && countConditions(ast as unknown as FilterAST) > 0) params.set("adv", encodeAdv(ast as unknown as FilterAST));
    else params.delete("adv");
    params.delete("page");
    const qs = params.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
    setOpen(false);
  }

  return (
    <div className="relative">
      <div className="flex items-center gap-1">
        <Button size="sm" variant={active ? "primary" : "secondary"} icon={<SlidersHorizontal className="size-3.5" aria-hidden />} onClick={() => setOpen((o) => !o)}>
          Advanced filter{active ? ` (${active})` : ""}
        </Button>
        {active > 0 && (
          <button type="button" className="btn-icon" aria-label="Clear advanced filter" onClick={() => { setDraft(emptyGroup()); go(null); }}>
            <X className="size-3.5" />
          </button>
        )}
      </div>
      {open && (
        <div style={{ width: "min(46rem, 92vw)" }} className="absolute right-0 z-40 mt-2 rounded-lg border border-border bg-card p-4 shadow-xl space-y-3">
          <div className="text-sm font-semibold">Show {subject === "investor" ? "clients" : "tasks"} where…</div>
          <FilterBuilder subject={subject} value={draft} onChange={setDraft} teamLookup />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button size="sm" variant="primary" onClick={() => go(draft)}>Apply</Button>
          </div>
        </div>
      )}
    </div>
  );
}
