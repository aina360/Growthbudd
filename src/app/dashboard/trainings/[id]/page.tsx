/** One training: its details, who came, and its files. */

import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarPlus, Pencil } from "lucide-react";
import { withTenant } from "@/db/client";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { RowActions } from "@/components/common/RowActions";
import { Details } from "@/components/company-master/Details";
import { Badge } from "@/components/ui/Badge";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { buttonClass } from "@/components/ui/button-class";
import { AttendanceCard } from "@/components/trainings/AttendanceCard";
import { StatusButton } from "@/components/trainings/StatusButton";
import { TrainingFiles } from "@/components/trainings/TrainingFiles";
import { formatIstDateTime, istToday } from "@/lib/dates/ist-input";
import { formatDate } from "@/lib/format";
import { mayEditTraining } from "@/lib/trainings/access";
import { categoryLabel, durationText, joiningLink, modeLabel, repeatLabel, statusLabel, statusTone } from "@/lib/trainings/entry";
import { requireTrainingPage } from "@/lib/trainings/page";
import { getTraining, trainingFiles, trainingPeople } from "@/lib/trainings/service";

export const dynamic = "force-dynamic";

export default async function TrainingPage({ params }: { params: Promise<{ id: string }> }) {
  const { session, scope, canManage, context } = await requireTrainingPage();
  const { id } = await params;
  const data = await withTenant(session.tenantId, async (tx) => {
    const training = await getTraining(tx, session.tenantId, scope, id);
    if (!training) return null;
    const people = await trainingPeople(tx, session.tenantId, scope, id);
    const files = await trainingFiles(tx, session.tenantId, scope, id);
    const earlier = training.previousId ? await getTraining(tx, session.tenantId, scope, training.previousId) : null;
    return { training, people, files, earlier };
  }, context);
  if (!data) notFound();
  const { training: t, people, files, earlier } = data;

  const canEdit = canManage && mayEditTraining(scope, t);
  // Attendance is marked from the day of the training on.
  const canMark = canManage && t.status !== "cancelled" && istToday(new Date(t.startsAt)) <= istToday();
  const link = joiningLink(t.venue);

  return (
    <div className="space-y-4">
      <PageHeaderCard
        title={<>{t.title} <Badge raw tone={statusTone(t.status)}>{statusLabel(t.status)}</Badge></>}
        breadcrumb={[{ label: canManage ? "Team Trainings" : "My Trainings", href: "/dashboard/trainings" }, { label: t.title }]}
        actions={canEdit && (
          <>
            <RowActions inline deleteUrl={`/api/trainings/${t.id}`} itemLabel="training" itemName={t.title} redirectTo="/dashboard/trainings" />
            {t.status === "planned" && <StatusButton trainingId={t.id} title={t.title} to="cancelled" />}
            {t.status === "cancelled" && <StatusButton trainingId={t.id} title={t.title} to="planned" />}
            <Link href={`/dashboard/trainings/${t.id}/edit`} className={buttonClass("secondary")}>
              <Pencil className="size-4" aria-hidden /> Edit
            </Link>
            {t.nextDue && (
              <Link href={`/dashboard/trainings/new?from=${t.id}`} className={buttonClass("primary")}>
                <CalendarPlus className="size-4" aria-hidden /> Schedule next
              </Link>
            )}
          </>
        )}
      />

      <Card>
        <CardHeader title="Details" />
        <CardBody>
          <Details
            items={[
              ["Date and time", formatIstDateTime(t.startsAt)],
              ["Duration", durationText(t.durationMinutes)],
              ["Type", categoryLabel(t.category)],
              ["Held", modeLabel(t.mode)],
              ["Trainer", t.trainer],
              ["Organisation", t.organisation],
              ["Place or link", link ? <a href={link} target="_blank" rel="noopener noreferrer" className="break-all text-primary hover:underline">{t.venue}</a> : t.venue],
              ["Compulsory", t.isMandatory && "Yes"],
              ["Repeats", repeatLabel(t.repeatMonths)],
              ["Due again", t.nextDue && formatDate(t.nextDue)],
              ["Earlier training", earlier && <Link href={`/dashboard/trainings/${earlier.id}`} className="text-primary hover:underline">{formatDate(earlier.startsAt)}</Link>],
              ["Set up by", canManage && t.createdByName],
              ["Notes", t.notes],
            ]}
          />
        </CardBody>
      </Card>

      {(canManage || people.some((p) => p.attendance !== "invited")) && (
        <AttendanceCard
          key={JSON.stringify(people)}
          trainingId={t.id}
          people={people}
          canMark={canMark}
          linkPeople={canManage}
        />
      )}

      <TrainingFiles
        trainingId={t.id}
        people={people.map((p) => ({ userId: p.userId, name: p.name }))}
        ownOnly={!canManage}
        trainingFilesAllowed={canEdit}
        files={files.map((f) => ({
          id: f.id, fileName: f.fileName, sizeBytes: f.sizeBytes, personName: f.personName, createdAt: f.createdAt,
          canRemove: f.uploadedBy === session.userId || canEdit || (scope.kind === "branch" && f.userId !== null),
        }))}
      />
    </div>
  );
}
