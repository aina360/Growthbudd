"use client";

/**
 * Evaluation: checks on your own practice, side by side as tabs.
 * "Cost of your hour" (what your time is worth), "Goal to effort" (the team your
 * goal needs) and "Diagnostic" (how automatic the practice is, in levels). They
 * all keep their numbers while you switch tabs.
 */

import { useState } from "react";
import { CostOfYourHour } from "./CostOfYourHour";
import { Diagnostic } from "./Diagnostic";
import { GoalToEffort } from "./GoalToEffort";
import { PreparedBy, type Prepared } from "./shared";

type Tab = "hour" | "effort" | "diagnostic";

const TABS: { key: Tab; label: string }[] = [
  { key: "hour", label: "Cost of your hour" },
  { key: "effort", label: "Goal to effort" },
  { key: "diagnostic", label: "Diagnostic" },
];

export function EvaluationApp({ initial, firmName }: { initial: Prepared; firmName: string }) {
  const [tab, setTab] = useState<Tab>("hour");
  const [prepared, setPrepared] = useState<Prepared>(initial);

  return (
    <div className="space-y-5">
      {/* The Diagnostic asks for its own name and firm on its title page. */}
      {tab !== "diagnostic" && <PreparedBy value={prepared} onChange={setPrepared} />}

      <div role="tablist" aria-label="Evaluation" className="flex gap-1 border-b border-border">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            type="button"
            id={`eval-tab-${t.key}`}
            aria-selected={tab === t.key}
            aria-controls={`eval-panel-${t.key}`}
            onClick={() => setTab(t.key)}
            className={`px-4 py-2 text-sm font-medium -mb-px border-b-2 transition-colors ${
              tab === t.key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Both stay mounted so the numbers survive a tab switch. */}
      <div role="tabpanel" id="eval-panel-hour" aria-labelledby="eval-tab-hour" hidden={tab !== "hour"}>
        <CostOfYourHour prepared={prepared} />
      </div>
      <div role="tabpanel" id="eval-panel-effort" aria-labelledby="eval-tab-effort" hidden={tab !== "effort"}>
        <GoalToEffort prepared={prepared} />
      </div>
      <div role="tabpanel" id="eval-panel-diagnostic" aria-labelledby="eval-tab-diagnostic" hidden={tab !== "diagnostic"}>
        <Diagnostic prepared={prepared} firmName={firmName} />
      </div>
    </div>
  );
}
