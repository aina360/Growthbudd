/** A task line's status, in the same colours on the list and the entry's page. */

import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { ACTIVITY_STATUS_LABELS, type ActivityStatus } from "@/lib/daily-activities/entry";

const TONE: Record<ActivityStatus, BadgeTone> = { completed: "success", in_progress: "info", pending: "warning" };

export function ActivityStatusBadge({ status }: { status: ActivityStatus }) {
  return <Badge tone={TONE[status] ?? "neutral"} raw>{ACTIVITY_STATUS_LABELS[status] ?? status}</Badge>;
}
