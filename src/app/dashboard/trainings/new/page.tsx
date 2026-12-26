/** Add a training. `?from=<id>` starts the next one of a training that repeats. */

import { redirect } from "next/navigation";
import { withTenant } from "@/db/client";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { TrainingForm, type TrainingFormValues } from "@/components/trainings/TrainingForm";
import { istDayInput, istToday, toIstInput } from "@/lib/dates/ist-input";
import { requireTrainingPage } from "@/lib/trainings/page";
import { getTraining, teamOptions, trainingPeople } from "@/lib/trainings/service";

export const dynamic = "force-dynamic";

const BLANK: TrainingFormValues = {
  title: "", category: "regulatory", mode: "in_person", startsAt: "", durationHours: "", trainer: "", organisation: "", venue: "",
  isMandatory: false, repeatMonths: "", notes: "", attendeeIds: [], previousId: "", allAttended: false,
};

export default async function NewTrainingPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { session, scope, canManage, context } = await requireTrainingPage();
  if (!canManage) redirect("/dashboard/trainings");
  const from = (await searchParams).from ?? "";

  const { team, earlier, people } = await withTenant(session.tenantId, async (tx) => {
    const team = await teamOptions(tx, session.tenantId, scope);
    const earlier = from ? await getTraining(tx, session.tenantId, scope, from) : null;
    return { team, earlier, people: earlier ? await trainingPeople(tx, session.tenantId, scope, earlier.id) : [] };
  }, context);

  let initial = BLANK;
  if (earlier) {
    const active = new Set(team.map((t) => t.id));
    // On the day it falls due, or tomorrow when that has gone, at the same time of day.
    const time = toIstInput(earlier.startsAt).slice(11);
    const due = earlier.nextDue && earlier.nextDue > istToday() ? `${earlier.nextDue}T${time}` : istDayInput(1, time);
    initial = {
      title: earlier.title, category: earlier.category, mode: earlier.mode, startsAt: due,
      durationHours: earlier.durationMinutes ? String(Math.round((earlier.durationMinutes / 60) * 100) / 100) : "",
      trainer: earlier.trainer ?? "", organisation: earlier.organisation ?? "", venue: earlier.venue ?? "",
      isMandatory: earlier.isMandatory, repeatMonths: earlier.repeatMonths ? String(earlier.repeatMonths) : "", notes: "",
      attendeeIds: people.map((p) => p.userId).filter((id) => active.has(id)), previousId: earlier.id, allAttended: false,
    };
  }

  return (
    <div className="max-w-3xl space-y-4">
      <PageHeaderCard
        title={earlier ? "Schedule the next training" : "Add training"}
        breadcrumb={[{ label: "Team Trainings", href: "/dashboard/trainings" }, { label: "Add training" }]}
      />
      <TrainingForm initial={initial} team={team} cancelHref={earlier ? `/dashboard/trainings/${earlier.id}` : "/dashboard/trainings"} />
    </div>
  );
}
