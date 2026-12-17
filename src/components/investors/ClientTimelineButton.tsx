"use client";

/** "View Timeline" on a client's profile: when they were added and every change since. */

import { TimelineButton } from "@/components/common/TimelineDialog";
import { buttonClass } from "@/components/ui/button-class";

export function ClientTimelineButton({ id }: { id: string }) {
  return (
    <TimelineButton
      url={`/api/investors/${id}/history`}
      createdLabel="Client Added"
      description="When this client was added and every change made to their profile, with who made it."
      unavailable="This client's history isn't available to you."
      earlierNote="Changes made before the timeline was switched on aren't listed here. Earlier edits made in the CRM are under ⋯ → Change history."
      className={buttonClass("secondary", "md", "w-full")}
    />
  );
}
