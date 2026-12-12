"use client";

/**
 * Evaluation: two checks on your own practice, side by side as tabs.
 * "Cost of your hour" (what your time is worth) and "Goal to effort" (the team
 * your goal needs). Both keep their numbers while you switch tabs.
 */

import { useState } from "react";
import { CostOfYourHour } from "./CostOfYourHour";
import { GoalToEffort } from "./GoalToEffort";
import { PreparedBy, type Prepared } from "./shared";

type Tab = "hour" | "effort";

const TABS: { key: Tab; label: string }[] = [
  { key: "hour", label: "Cost of your hour" },
  { key: "effort", label: "Goal to effort" },
];

export function EvaluationApp({ initial }: { initial: Prepared }) {
  const [tab, setTab] = useState<Tab>("hour");
  const [prepared, setPrepared] = useState<Prepared>(initial);

  return (
    <div className="space-y-5">
      <PreparedBy value={prepared} onChange={setPrepared} />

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
    </div>
  );
}
