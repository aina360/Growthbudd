"use client";

/** The side panel for one lead on the Leads list (components/common/QuickViewPanel). */
import { Fact, Figure, QuickViewPanel, type QuickViewSteps, type QuickViewTab } from "@/components/common/QuickViewPanel";
import { leadScoreBand } from "@/lib/leads/scoring";
import { leadSourceLabel } from "@/lib/leads/sources";
import { formatDate, formatINR } from "@/lib/utils";

export type SidePeekLead = {
  id: string;
  name: string;
  avatarUrl?: string | null;
  phone?: string | null;
  email?: string | null;
  stage: string;
  stageLabel: string;
  stageTone: string;
  source: string;
  intendedAmount?: string | null;
  nextFollowUpAt?: string | null;
  owner?: string | null;
  score: number;
};

export function LeadSidePeek({ lead, startTab, steps, onClose }: {
  lead: SidePeekLead | null;
  startTab?: QuickViewTab;
  steps?: QuickViewSteps;
  onClose: () => void;
}) {
  if (!lead) return null;
  const band = leadScoreBand(lead.score);
  return (
    <QuickViewPanel
      subject={{ type: "lead", id: lead.id, name: lead.name, phone: lead.phone, email: lead.email }}
      avatarSrc={lead.avatarUrl ? `/api/leads/${lead.id}/avatar` : null}
      startTab={startTab}
      steps={steps}
      onClose={onClose}
      chips={
        <>
          <span className="chip bg-secondary text-xs text-foreground">{lead.stageLabel}</span>
          <span className={`chip border text-xs ${band.chip}`}>Score {lead.score}</span>
        </>
      }
      figures={
        <div className="flex divide-x divide-border border-b border-border">
          <Figure label="Intended amount">{lead.intendedAmount ? formatINR(Number(lead.intendedAmount)) : "—"}</Figure>
          <Figure label="Source">{leadSourceLabel(lead.source)}</Figure>
        </div>
      }
      overview={
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4">
          <Fact label="Owner (RM)">{lead.owner ?? "Unassigned"}</Fact>
          <Fact label="Next follow-up">{lead.nextFollowUpAt ? formatDate(lead.nextFollowUpAt) : "Not set"}</Fact>
        </dl>
      }
    />
  );
}
