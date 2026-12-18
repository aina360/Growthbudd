"use client";

/**
 * Settings → Masters → Client Categories: "Assign automatically".
 * The rule is lib/investors/category-rules.ts; saving it grades the book.
 */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Loader2 } from "lucide-react";
import { buttonClass } from "@/components/ui/button-class";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { notify } from "@/components/ui/Toast";
import {
  CATEGORY_BASES,
  SUGGESTED_BANDS,
  categoryLadder,
  ladderProblem,
  type CategoryBasis,
  type CategoryRule,
} from "@/lib/investors/category-rules";
import type { CategoryRow } from "@/lib/investors/client-categories";

type Preview = { counts: Record<string, number>; changing: number; graded: number };

const inr = (n: number | null) => (n === null ? "" : String(n));
const short = (n: number) =>
  n >= 1_00_00_000 ? `₹${+(n / 1_00_00_000).toFixed(2)} Cr` : n >= 1_00_000 ? `₹${+(n / 1_00_000).toFixed(2)} L` : `₹${n.toLocaleString("en-IN")}`;

export function CategoryRulesCard({ rows, initialRule, initialPreview, canEdit }: { rows: CategoryRow[]; initialRule: CategoryRule; initialPreview: Preview; canEdit: boolean }) {
  const router = useRouter();
  // A firm opening it for the first time starts from the suggested tiers.
  const [rule, setRule] = useState<CategoryRule>(() => {
    if (Object.keys(initialRule.bands).length) return initialRule;
    const bands: CategoryRule["bands"] = {};
    categoryLadder(initialRule, rows).forEach((s, i) => {
      if (!s.catchAll && SUGGESTED_BANDS[i]) bands[s.code] = { ...SUGGESTED_BANDS[i] };
    });
    return { ...initialRule, bands };
  });
  const [preview, setPreview] = useState<Preview>(initialPreview);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);

  const ladder = categoryLadder(rule, rows);
  const problem = rule.enabled ? ladderProblem(ladder, rule.basis) : null;

  function change(next: CategoryRule) {
    setRule(next);
    setDirty(true);
  }
  function setBand(code: string, field: "minAum" | "minSip", raw: string) {
    const digits = raw.replace(/[^0-9]/g, "");
    const cur = rule.bands[code] ?? { minAum: null, minSip: null };
    change({ ...rule, bands: { ...rule.bands, [code]: { ...cur, [field]: digits ? Number(digits) : null } } });
  }

  async function post(dryRun: boolean) {
    const res = await fetch("/api/client-categories/rule", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rule, dryRun }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error ?? "Could not save");
    return j;
  }

  async function save() {
    setBusy(true);
    try {
      if (rule.enabled) {
        const { preview: p } = await post(true);
        setPreview(p);
        if (p.changing > 0 && !(await confirmDialog(`${p.changing.toLocaleString("en-IN")} client${p.changing === 1 ? "" : "s"} will move to a new category. Save and apply?`))) return;
      }
      const j = await post(false);
      setDirty(false);
      notify.success(rule.enabled ? `Saved. ${Number(j.changed ?? 0).toLocaleString("en-IN")} client categories updated.` : "Saved. Categories are now set by hand.");
      router.refresh();
    } catch (e) {
      notify.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const showAum = rule.basis !== "sip";
  const showSip = rule.basis !== "aum";

  return (
    <div className="card-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={rule.enabled} disabled={!canEdit} onChange={(e) => change({ ...rule, enabled: e.target.checked })} />
          Assign automatically
        </label>
        <Link href="/dashboard/investors/category-changes" className={buttonClass("ghost", "sm")}>
          <ArrowRightLeft className="size-4" /> Category changes
        </Link>
      </div>

      {rule.enabled && (
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">Based on</span>
            <div className="dash-seg" role="group">
              {CATEGORY_BASES.map((b) => (
                <button
                  key={b.value}
                  type="button"
                  disabled={!canEdit}
                  aria-pressed={rule.basis === b.value}
                  onClick={() => change({ ...rule, basis: b.value as CategoryBasis })}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="py-2 pr-4 text-left">Category</th>
                  {showAum && <th className="py-2 pr-4 text-left">Family AUM from (₹)</th>}
                  {showSip && <th className="py-2 pr-4 text-left">Family SIP from (₹ / month)</th>}
                  <th className="py-2 pr-4 text-right">Clients</th>
                </tr>
              </thead>
              <tbody>
                {ladder.map((s) => (
                  <tr key={s.code}>
                    <td className="py-2 pr-4 font-medium">{s.label}</td>
                    {s.catchAll ? (
                      <td colSpan={(showAum ? 1 : 0) + (showSip ? 1 : 0)} className="py-2 pr-4 text-muted-foreground">Everyone else</td>
                    ) : (
                      <>
                        {showAum && (
                          <td className="py-2 pr-4">
                            <input
                              inputMode="numeric"
                              disabled={!canEdit}
                              value={inr(rule.bands[s.code]?.minAum ?? null)}
                              onChange={(e) => setBand(s.code, "minAum", e.target.value)}
                              className="w-36 rounded border bg-background px-2 py-1"
                              aria-label={`${s.label} family AUM from`}
                            />
                            {rule.bands[s.code]?.minAum ? <span className="ml-2 text-xs text-muted-foreground">{short(rule.bands[s.code]!.minAum!)}</span> : null}
                          </td>
                        )}
                        {showSip && (
                          <td className="py-2 pr-4">
                            <input
                              inputMode="numeric"
                              disabled={!canEdit}
                              value={inr(rule.bands[s.code]?.minSip ?? null)}
                              onChange={(e) => setBand(s.code, "minSip", e.target.value)}
                              className="w-36 rounded border bg-background px-2 py-1"
                              aria-label={`${s.label} family SIP from`}
                            />
                            {rule.bands[s.code]?.minSip ? <span className="ml-2 text-xs text-muted-foreground">{short(rule.bands[s.code]!.minSip!)}</span> : null}
                          </td>
                        )}
                      </>
                    )}
                    <td className="py-2 text-right tabular-nums">{dirty ? "—" : (preview.counts[s.code] ?? 0).toLocaleString("en-IN")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">Family heads and clients with no family. Family members keep their own category.</p>
          {problem && <p className="text-sm text-destructive">{problem}</p>}
        </div>
      )}

      {canEdit && (dirty || (rule.enabled && preview.changing > 0)) && (
        <div className="flex justify-end border-t px-4 py-3">
          <button type="button" onClick={save} disabled={busy || !!problem} className={buttonClass("primary", "sm")}>
            {busy && <Loader2 className="size-4 animate-spin" />} Save and apply
          </button>
        </div>
      )}
    </div>
  );
}
