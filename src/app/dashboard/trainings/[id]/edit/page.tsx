/** Edit a training and who is on it. */

import { notFound, redirect } from "next/navigation";
import { withTenant } from "@/db/client";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { TrainingForm } from "@/components/trainings/TrainingForm";
import { toIstInput } from "@/lib/dates/ist-input";
import { mayEditTraining } from "@/lib/trainings/access";
import { requireTrainingPage } from "@/lib/trainings/page";
import { getTraining, teamOptions, trainingPeople } from "@/lib/trainings/service";

export const dynamic = "force-dynamic";

export default async function EditTrainingPage({ params }: { params: Promise<{ id: string }> }) {
  const { session, scope, canManage, context } = await requireTrainingPage();
  const { id } = await params;
  const data = await withTenant(session.tenantId, async (tx) => {
    const training = await getTraining(tx, session.tenantId, scope, id);
    if (!training) return null;
    return { training, people: await trainingPeople(tx, session.tenantId, scope, id), team: await teamOptions(tx, session.tenantId, scope) };
  }, context);
  if (!data) notFound();
  const { training: t, people, team } = data;
  if (!canManage || !mayEditTraining(scope, t)) redirect(`/dashboard/trainings/${id}`);

  // Someone who has since left the firm stays on the trainings they attended.
  const known = new Set(team.map((x) => x.id));
  const options = [...team, ...people.filter((p) => !known.has(p.userId)).map((p) => ({ id: p.userId, name: `${p.name} (left)`, branch: p.branch }))];

  return (
    <div className="max-w-3xl space-y-4">
      <PageHeaderCard
        title="Edit training"
        breadcrumb={[{ label: "Team Trainings", href: "/dashboard/trainings" }, { label: t.title, href: `/dashboard/trainings/${id}` }, { label: "Edit" }]}
      />
      <TrainingForm
        id={id}
        team={options}
        cancelHref={`/dashboard/trainings/${id}`}
        initial={{
          title: t.title, category: t.category, mode: t.mode, startsAt: toIstInput(t.startsAt),
          durationHours: t.durationMinutes ? String(Math.round((t.durationMinutes / 60) * 100) / 100) : "",
          trainer: t.trainer ?? "", organisation: t.organisation ?? "", venue: t.venue ?? "", isMandatory: t.isMandatory,
          repeatMonths: t.repeatMonths ? String(t.repeatMonths) : "", notes: t.notes ?? "",
          attendeeIds: people.map((p) => p.userId), previousId: "", allAttended: false,
        }}
      />
    </div>
  );
}
