/** One company employee: their details, company history, meetings, tasks, follow-ups and notes. */

import Link from "next/link";
import { notFound } from "next/navigation";
import { withTenant } from "@/db/client";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { RowActions } from "@/components/common/RowActions";
import { Details } from "@/components/company-master/Details";
import { ChangeCompanyButton, EditPersonButton } from "@/components/company-master/PersonDialogs";
import { AddMeetingButton, AddTaskButton, NoteForm } from "@/components/company-master/WorkDialogs";
import { MeetingRows, NoteRows, TaskRows } from "@/components/company-master/WorkLists";
import { HistoryTable } from "@/components/company-master/tables";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { can } from "@/lib/auth/rbac";
import { istToday } from "@/lib/dates/ist-input";
import { formatDate } from "@/lib/format";
import { personLabel } from "@/lib/company-master/entry";
import { requireCompanyPage } from "@/lib/company-master/page";
import { companyOptions, getPerson, personHistory, personNotes, personWork, teamOptions } from "@/lib/company-master/service";

export const dynamic = "force-dynamic";

export default async function CompanyPersonPage({ params }: { params: Promise<{ contactId: string }> }) {
  const { session, canEdit, context } = await requireCompanyPage();
  const { contactId } = await params;
  const data = await withTenant(session.tenantId, async (tx) => {
    const person = await getPerson(tx, session.tenantId, contactId);
    if (!person) return null;
    return {
      person,
      history: await personHistory(tx, session.tenantId, person.id),
      notes: await personNotes(tx, session.tenantId, person.id),
      work: await personWork(tx, session, person.id),
      companies: await companyOptions(tx, session.tenantId),
      team: await teamOptions(tx, session.tenantId),
    };
  }, context);
  if (!data) notFound();
  const { person, history, notes, work, companies, team } = data;

  const cap = (c: Parameters<typeof can>[1]) => can(session.roles, c, session.permissions);
  const canTask = cap("task.edit.all") || cap("task.edit.assigned");
  const canMeet = cap("review_meeting.manage.all") || cap("review_meeting.manage.assigned");
  const forPerson = { personId: person.id, label: personLabel(person.name, person.companyName), team, currentUserId: session.userId };
  const followUps = work.tasks?.filter((t) => t.type === "follow_up") ?? [];
  const tasks = work.tasks?.filter((t) => t.type !== "follow_up") ?? [];

  return (
    <div className="space-y-4">
      <PageHeaderCard
        title={person.name}
        subtitle={<>{person.designation ? `${person.designation} · ` : ""}<Link className="hover:underline" href={`/dashboard/companies/${person.companyId}`}>{person.companyName}</Link></>}
        breadcrumb={[
          { label: "Company Master", href: "/dashboard/companies" },
          { label: person.companyName, href: `/dashboard/companies/${person.companyId}` },
          { label: person.name },
        ]}
        actions={canEdit && (
          <>
            <RowActions inline deleteUrl={`/api/company-contacts/${person.id}`} itemLabel="employee" itemName={person.name} redirectTo={`/dashboard/companies/${person.companyId}`} confirmNote="Their meetings and tasks stay in Meetings and Tasks." />
            <EditPersonButton
              id={person.id}
              initial={{
                name: person.name,
                designation: person.designation ?? "",
                mobile: person.mobile ?? "",
                email: person.email ?? "",
                branch: person.branch ?? "",
                department: person.department ?? "",
                joinedOn: person.joinedOn ?? "",
              }}
            />
            <ChangeCompanyButton
              id={person.id}
              name={person.name}
              currentCompanyId={person.companyId}
              mobile={person.mobile ?? ""}
              email={person.email ?? ""}
              companies={companies}
              today={istToday()}
            />
          </>
        )}
      />

      <Card>
        <CardHeader title="Details" />
        <CardBody>
          <Details
            items={[
              ["Company", person.companyName],
              ["At this company since", person.joinedOn && formatDate(person.joinedOn)],
              ["Designation", person.designation],
              ["Mobile number", person.mobile && <a className="hover:underline" href={`tel:${person.mobile}`}>{person.mobile}</a>],
              ["Email", person.email && <a className="hover:underline" href={`mailto:${person.email}`}>{person.email}</a>],
              ["Branch", person.branch],
              ["Department", person.department],
            ]}
          />
        </CardBody>
      </Card>

      {history.length > 0 && (
        <Card>
          <CardHeader title="Company history" />
          <div className="px-4 pb-4 sm:px-5">
            <HistoryTable rows={history} />
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {work.meetings && (
          <Card>
            <CardHeader title={`Meetings (${work.meetings.length})`} action={canMeet && <AddMeetingButton {...forPerson} />} />
            <CardBody><MeetingRows rows={work.meetings} /></CardBody>
          </Card>
        )}
        {work.tasks && (
          <>
            <Card>
              <CardHeader title={`Follow-ups (${followUps.length})`} action={canTask && <AddTaskButton {...forPerson} followUp />} />
              <CardBody><TaskRows rows={followUps} empty="No follow-ups recorded." /></CardBody>
            </Card>
            <Card>
              <CardHeader title={`Tasks (${tasks.length})`} action={canTask && <AddTaskButton {...forPerson} />} />
              <CardBody><TaskRows rows={tasks} empty="No tasks recorded." /></CardBody>
            </Card>
          </>
        )}
        <Card>
          <CardHeader title={`Notes (${notes.length})`} />
          <CardBody>
            {canEdit && <div className="pb-2"><NoteForm personId={person.id} /></div>}
            <NoteRows personId={person.id} rows={notes} canEdit={canEdit} />
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
