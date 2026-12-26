"use client";

/**
 * What the client already holds, beside the recommendations — the holdings and
 * running SIPs on record, each with the change it can take. Picking one adds
 * the line with the scheme, folio and amount already filled.
 */

import { useState } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { SelectField } from "@/components/ui/SelectField";
import type { ProposalLineItem, RecommendationType } from "@/db/schema/proposals";
import type { HeldScheme, HeldSip, ProposalSnapshot } from "@/lib/proposals/snapshot";
import { aboutSip, isPortfolioChange, RT_LABEL } from "@/lib/proposals/items";
import { memberIdOf } from "@/lib/proposals/members-core";

export type FamilyMember = { id: string; name: string };

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const SHOWN = 6;

const CHANGES: Array<{ type: RecommendationType; label: string }> = [
  { type: "switch", label: RT_LABEL.switch },
  { type: "redeem_repurchase", label: RT_LABEL.redeem_repurchase },
  { type: "redeem", label: RT_LABEL.redeem },
  { type: "swp", label: "Start SWP" },
  { type: "stp", label: "Start STP" },
  { type: "lumpsum", label: "Invest more" },
];

/** A line about a holding, ready for its amount. */
export function lineForHolding(h: HeldScheme, type: RecommendationType, category?: string): ProposalLineItem {
  return {
    kind: "mf",
    recommendationType: type,
    schemeName: h.schemeName,
    schemeCode: h.schemeCode ?? undefined,
    folioNumber: h.folioNumber ?? undefined,
    amcName: h.amcName ?? undefined,
    category: category ?? h.category ?? undefined,
    planType: "regular",
  } as ProposalLineItem;
}

/** A line that stops or changes a running SIP. */
export function lineForSip(s: HeldSip, type: "sip_stop" | "sip_change"): ProposalLineItem {
  return {
    kind: "mf",
    recommendationType: type,
    schemeName: s.schemeName,
    schemeCode: s.schemeCode ?? undefined,
    folioNumber: s.folioNumber ?? undefined,
    amcName: s.amcName ?? undefined,
    sipId: s.id,
    sipAmount: s.amount,
    sipFrequency: s.frequency,
    sipDayNow: Number(s.day) || undefined,
    planType: "regular",
  } as ProposalLineItem;
}

export const sipFrequencyText = (f?: string | null) => (f && f !== "monthly" ? ` ${f.replace(/_/g, "-")}` : "/month");

export function PortfolioPanel({
  members, activeId, onActive, snapshot, loading, items, mapCategory, onAdd,
}: {
  /** The family's members; empty for a single client. */
  members: FamilyMember[];
  activeId: string | null;
  onActive: (id: string) => void;
  snapshot: ProposalSnapshot | null;
  loading: boolean;
  items: ProposalLineItem[];
  mapCategory: (raw?: string | null) => string | undefined;
  onAdd: (item: ProposalLineItem) => void;
}) {
  const [open, setOpen] = useState(true);
  const [all, setAll] = useState(false);
  const held = snapshot?.holdings?.schemes ?? [];
  const sips = snapshot?.holdings?.sips ?? [];
  if (!members.length && !held.length && !sips.length) return null;

  const mine = (items as any[]).filter((it) => it.kind === "mf" && (!members.length || memberIdOf(it) === activeId || (!memberIdOf(it) && !members.some((m) => m.id === activeId))));
  const sipLine = (s: HeldSip) => mine.find((it) => aboutSip(it.recommendationType) && it.sipId === s.id);
  const changing = (h: HeldScheme) =>
    mine.filter((it) => isPortfolioChange(it.recommendationType) && !aboutSip(it.recommendationType) && it.schemeName === h.schemeName && (it.folioNumber ?? null) === h.folioNumber);
  const total = held.reduce((s, h) => s + h.value, 0);

  return (
    <section className="rounded-xl border border-border/70" aria-label="Current portfolio">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left">
        <span className="text-sm font-semibold">Current portfolio</span>
        <span className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
          {snapshot?.holdings && <>{inr(snapshot.holdings.aum)}{snapshot.holdings.sipBook > 0 && <> · SIP {inr(snapshot.holdings.sipBook)}/month</>}</>}
          <ChevronDown className={`size-4 transition ${open ? "rotate-180" : ""}`} />
        </span>
      </button>
      {open && (
        <div className="space-y-4 border-t border-border/70 px-4 py-3">
          {members.length > 0 && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Family member">
              {members.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={m.id === activeId}
                  onClick={() => { setAll(false); onActive(m.id); }}
                  className={`rounded-full border px-3 py-1 text-xs ${m.id === activeId ? "border-primary bg-primary/10 font-semibold text-primary" : "border-border text-muted-foreground hover:bg-secondary"}`}
                >
                  {m.name}
                </button>
              ))}
            </div>
          )}
          {loading && !snapshot ? (
            <p className="text-sm text-muted-foreground"><Loader2 className="mr-2 inline size-4 animate-spin" />Loading holdings…</p>
          ) : !held.length && !sips.length ? (
            <p className="text-sm text-muted-foreground">No mutual fund holdings on record.</p>
          ) : (
            <>
              {held.length > 0 && (
                <ul className="divide-y divide-border/70">
                  {(all ? held : held.slice(0, SHOWN)).map((h, i) => {
                    const used = changing(h);
                    return (
                      <li key={`${h.schemeCode ?? h.schemeName}|${h.folioNumber ?? ""}|${i}`} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-2">
                        <div className="min-w-0 flex-1 basis-56">
                          <p className="text-sm font-medium">{h.schemeName}</p>
                          <p className="text-2xs text-muted-foreground">
                            {[h.folioNumber && `Folio ${h.folioNumber}`, used.length ? `${used.map((u) => RT_LABEL[u.recommendationType as RecommendationType]).join(", ")} in this proposal` : null].filter(Boolean).join(" · ")}
                          </p>
                        </div>
                        <p className="text-right text-sm tabular-nums">
                          {inr(h.value)}
                          {total > 0 && <span className="ml-1.5 text-2xs text-muted-foreground">{Math.round((h.value / total) * 100)}%</span>}
                        </p>
                        <div className="w-44">
                          <SelectField
                            value=""
                            aria-label={`Change ${h.schemeName}`}
                            onChange={(e) => {
                              const type = e.target.value as RecommendationType;
                              if (type) onAdd(lineForHolding(h, type, mapCategory(h.category)));
                            }}
                            className="input-base text-xs"
                          >
                            <option value="">Change…</option>
                            {CHANGES.map((c) => <option key={c.type} value={c.type}>{c.label}</option>)}
                          </SelectField>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {held.length > SHOWN && (
                <button type="button" onClick={() => setAll((a) => !a)} className="btn-ghost text-xs">
                  {all ? "Show fewer" : `Show all ${held.length} schemes`}
                </button>
              )}
              {sips.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold text-muted-foreground">Running SIPs</h4>
                  <ul className="divide-y divide-border/70">
                    {sips.map((s) => {
                      const line = sipLine(s);
                      return (
                      <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-2">
                        <div className="min-w-0 flex-1 basis-56">
                          <p className="text-sm font-medium">{s.schemeName}</p>
                          <p className="text-2xs text-muted-foreground">
                            {[s.folioNumber && `Folio ${s.folioNumber}`, s.day && `Debited on day ${s.day}`, line && `${RT_LABEL[line.recommendationType as RecommendationType]} in this proposal`].filter(Boolean).join(" · ")}
                          </p>
                        </div>
                        <p className="text-sm tabular-nums">{inr(s.amount)}{sipFrequencyText(s.frequency)}</p>
                        <div className="flex w-44 gap-1.5">
                          {(["sip_change", "sip_stop"] as const).map((type) => (
                            <button
                              key={type}
                              type="button"
                              disabled={!!line}
                              aria-label={`${RT_LABEL[type]}: ${s.schemeName}`}
                              onClick={() => onAdd(lineForSip(s, type))}
                              className="btn-secondary flex-1 justify-center text-xs"
                            >
                              {type === "sip_change" ? "Change" : "Stop"}
                            </button>
                          ))}
                        </div>
                      </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
