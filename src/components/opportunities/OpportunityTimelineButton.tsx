"use client";

/** "View Timeline" on an opportunity's page: its history and every change to it. */

import { TimelineButton } from "@/components/common/TimelineDialog";
import { buttonClass } from "@/components/ui/button-class";

export function OpportunityTimelineButton({ id }: { id: string }) {
  return (
    <TimelineButton
      url={`/api/opportunities/${id}/history`}
      createdLabel="Opportunity Opened"
      description="When this opportunity was opened and every change made to it, with who made it."
      unavailable="This opportunity's history isn't available to you."
      earlierNote="This opportunity was edited before field-by-field history was switched on, so those earlier edits aren't itemised here. Its journey steps and tasks are listed."
      className={buttonClass("secondary")}
    />
  );
}
