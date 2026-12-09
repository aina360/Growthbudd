"use client";

/**
 * "View Timeline" on a task: the shared popup (components/common/TimelineDialog)
 * over GET /api/tasks/[id]/history, which the `tasks_record_history` trigger
 * (migration 0284) feeds.
 */

import { TimelineButton } from "@/components/common/TimelineDialog";

export function TaskTimelineButton({ taskId }: { taskId: string }) {
  return (
    <TimelineButton
      url={`/api/tasks/${taskId}/history`}
      createdLabel="Task Created"
      description="When this task was created and every change made to it, with who made it."
      unavailable="This task's history isn't available to you."
      earlierNote="This task was edited before field-by-field history was switched on, so those earlier edits aren't itemised here."
      className="btn-secondary text-xs inline-flex items-center gap-1.5 shrink-0"
    />
  );
}
