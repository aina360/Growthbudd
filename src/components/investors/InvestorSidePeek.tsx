"use client";

/** The side panel for one client on the Clients list (components/common/QuickViewPanel). */
import { useEffect, useState } from "react";
import { Fact, Figure, QuickViewPanel, type QuickViewSteps, type QuickViewTab } from "@/components/common/QuickViewPanel";
import { InlineEmpty } from "@/components/common/EmptyState";
import { isKycDone } from "@/lib/kyc/status";
import { healthBandClasses, type HealthBand } from "@/lib/investors/health";
import { humanise } from "@/lib/format";
import { formatINR } from "@/lib/utils";

export type SidePeekInvestor = {
  id: string;
  name: string;
  avatarUrl?: string | null;
  pan?: string | null;
  phone?: string | null;
  email?: string | null;
  aum?: number;
  sip?: number;
  serviceTier?: string | null;
  clientCategory?: string | null;
  segmentTag?: string | null;
  kycStatus?: string | null;
  status?: string | null;
  healthScore?: number;
  healthBand?: HealthBand;
  completeness?: number;
};

type Folio = { id: string; schemeName?: string | null; amcName?: string | null; folioNumber?: string | null; currentValue?: string | number | null };
type Details = {
  id: string;
  rm: string | null;
  branch: string | null;
  health: { score: number; band: HealthBand } | null;
  folios: Folio[];
};

/** Nothing on record is a dash with its reason, never ₹0 — as on the client page. */
function NoFigure({ why }: { why: string }) {
  return <span className="font-normal text-muted-foreground" title={why}>—<span className="sr-only"> {why}</span></span>;
}

export function InvestorSidePeek({ investor, startTab, steps, onClose, showAum = true, showSip = true }: {
  investor: SidePeekInvestor | null;
  startTab?: QuickViewTab;
  steps?: QuickViewSteps;
  onClose: () => void;
  /** The firm's plan may hide these, as it does on the list. */
  showAum?: boolean;
  showSip?: boolean;
}) {
  const id = investor?.id;
  const [loaded, setLoaded] = useState<Details | null>(null);
  useEffect(() => {
    if (!id) return;
    const stop = new AbortController();
    fetch(`/api/investors/${id}`, { signal: stop.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && !stop.signal.aborted) {
          setLoaded({ id, rm: d.rm?.name ?? null, branch: d.branch?.name ?? null, health: d.health ?? null, folios: d.folios ?? [] });
        }
      })
      .catch(() => {});
    return () => stop.abort();
  }, [id]);

  if (!investor) return null;
  const d = loaded?.id === investor.id ? loaded : null;
  // The API scores live and keeps the stored score equal, so prefer it to the row's copy.
  const score = d?.health?.score ?? investor.healthScore;
  const band = d?.health?.band ?? investor.healthBand;
  const held = (d?.folios ?? []).filter((f) => Number(f.currentValue ?? 0) > 0)
    .sort((a, b) => Number(b.currentValue ?? 0) - Number(a.currentValue ?? 0));

  return (
    <QuickViewPanel
      subject={{ type: "investor", id: investor.id, name: investor.name, phone: investor.phone, email: investor.email }}
      avatarSrc={investor.avatarUrl ? `/api/investors/${investor.id}/avatar` : null}
      startTab={startTab}
      steps={steps}
      onClose={onClose}
      chips={
        <>
          {investor.pan && <span className="font-mono text-muted-foreground">{investor.pan}</span>}
          {investor.kycStatus && (
            <span className={`chip text-xs ${isKycDone(investor.kycStatus) ? "bg-secondary text-foreground" : "bg-warning/10 text-warning-foreground"}`}>
              KYC {humanise(investor.kycStatus)}
            </span>
          )}
        </>
      }
      figures={
        <div className="flex divide-x divide-border border-b border-border">
          {showAum && <Figure label="AUM">{(investor.aum ?? 0) > 0 ? formatINR(investor.aum ?? 0) : <NoFigure why="No valuation yet" />}</Figure>}
          {showSip && <Figure label="SIP / month">{(investor.sip ?? 0) > 0 ? formatINR(investor.sip ?? 0) : <NoFigure why="No active SIP" />}</Figure>}
          <Figure label="Health">{score == null ? "—" : `${score}/100${band ? ` · ${healthBandClasses(band).label}` : ""}`}</Figure>
        </div>
      }
      overview={
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4">
            <Fact label="RM">{d ? d.rm ?? "Unassigned" : "…"}</Fact>
            <Fact label="Branch">{d ? d.branch ?? "Not set" : "…"}</Fact>
            <Fact label="Category">{investor.clientCategory ?? "Not set"}</Fact>
            <Fact label="Segment">{investor.segmentTag ?? "Not set"}</Fact>
          </dl>
          {showAum && d && (
            <section>
              <h3 className="mb-2 font-semibold text-foreground">Largest holdings</h3>
              {held.length === 0 ? (
                <InlineEmpty message="No mutual fund folios with a value." />
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {held.slice(0, 5).map((f) => (
                    <li key={f.id} className="flex items-center justify-between gap-3 px-3 py-2">
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-foreground">{f.schemeName ?? f.amcName}</span>
                        <span className="text-xs text-muted-foreground">Folio {f.folioNumber}</span>
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums">{formatINR(Number(f.currentValue ?? 0))}</span>
                    </li>
                  ))}
                </ul>
              )}
              {held.length > 5 && <p className="mt-1.5 text-xs text-muted-foreground">{held.length - 5} more on the client page.</p>}
            </section>
          )}
        </>
      }
    />
  );
}
