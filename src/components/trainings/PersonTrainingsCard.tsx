/** A team member's trainings on their own page: this year's total and the latest few. */

import Link from "next/link";
import { InlineEmpty } from "@/components/common/EmptyState";
import { Badge } from "@/components/ui/Badge";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { formatDate } from "@/lib/format";
import { attendanceLabel, attendanceTone, categoryLabel, durationText } from "@/lib/trainings/entry";
import type { PersonSummary, PersonTraining } from "@/lib/trainings/service";

export function PersonTrainingsCard({ userId, year, trainings, canManage }: {
  userId: string; year: PersonSummary; trainings: PersonTraining[]; canManage: boolean;
}) {
  const hours = year.hours === null ? null : Math.round(year.hours * 10) / 10;
  const thisYear = [
    `${year.attended} attended this year`,
    hours === null ? null : `${hours} ${hours === 1 ? "hour" : "hours"}`,
    year.missed ? `${year.missed} missed` : null,
  ].filter(Boolean).join(" · ");

  return (
    <Card>
      <CardHeader
        title="Trainings"
        action={trainings.length > 0 && (
          <Link href={canManage ? `/dashboard/trainings?person=${userId}` : "/dashboard/trainings"} className="text-sm text-primary hover:underline">See all</Link>
        )}
      />
      <CardBody className="space-y-2">
        {trainings.length === 0 ? (
          <InlineEmpty message="No trainings recorded." />
        ) : (
          <>
            <div className="text-sm text-muted-foreground">{thisYear}</div>
            <ul className="divide-y divide-border">
              {trainings.map((t) => (
                <li key={t.id} className="flex items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <Link href={`/dashboard/trainings/${t.id}`} className="text-sm font-medium hover:underline">{t.title}</Link>
                    <div className="text-xs text-muted-foreground">
                      {[formatDate(t.startsAt), categoryLabel(t.category), durationText(t.durationMinutes), t.score === null ? null : `Score ${t.score}%`].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  {t.attendance === "invited" && new Date(t.startsAt).getTime() > Date.now()
                    ? <Badge raw tone="info">Planned</Badge>
                    : <Badge raw tone={attendanceTone(t.attendance)}>{attendanceLabel(t.attendance)}</Badge>}
                </li>
              ))}
            </ul>
          </>
        )}
      </CardBody>
    </Card>
  );
}
