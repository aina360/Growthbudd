"use client";

/** "View Timeline" on a meeting's page: when it was scheduled and every change to it. */

import { TimelineButton } from "@/components/common/TimelineDialog";
import { buttonClass } from "@/components/ui/button-class";

export function MeetingTimelineButton({ id }: { id: string }) {
  return (
    <TimelineButton
      url={`/api/review-meetings/${id}/history`}
      createdLabel="Meeting Scheduled"
      description="When this meeting was scheduled and every change made to it, with who made it."
      unavailable="This meeting's history isn't available to you."
      earlierNote="This meeting was edited before field-by-field history was switched on, so those earlier edits aren't itemised here."
      className={buttonClass("secondary")}
    />
  );
}
