"use client";

/** The Company Master lists. A row opens the company, or the person. */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { RowActions } from "@/components/common/RowActions";
import { Badge } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { formatDate } from "@/lib/format";
import { companyTypeLabel } from "@/lib/company-master/entry";
import type { CompanyRow, MoveRow, PersonRow } from "@/lib/company-master/service";

const name = (href: string, label: string) => (
  <Link href={href} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{label}</Link>
);

const phone = (v: string | null) =>
  v ? <a href={`tel:${v}`} className="whitespace-nowrap hover:underline" onClick={(e) => e.stopPropagation()}>{v}</a> : null;

const mail = (v: string | null) =>
  v ? <a href={`mailto:${v}`} className="break-all hover:underline" onClick={(e) => e.stopPropagation()}>{v}</a> : null;

const stints = (from: string | null, to: string) => `${from ? formatDate(from) : "—"} to ${formatDate(to)}`;

export function CompaniesTable({ rows, canEdit, empty }: { rows: CompanyRow[]; canEdit: boolean; empty?: React.ReactNode }) {
  const router = useRouter();
  const columns: Column<CompanyRow>[] = [
    {
      key: "name", header: "Company",
      cell: (r) => (
        <div className="min-w-0">
          {name(`/dashboard/companies/${r.id}`, r.name)}
          {r.city && <div className="text-xs text-muted-foreground">{r.city}</div>}
        </div>
      ),
    },
    { key: "type", header: "Type", cell: (r) => <Badge raw>{companyTypeLabel(r.companyType)}</Badge> },
    { key: "people", header: "Employees", align: "right", cell: (r) => <span className="tabular-nums">{r.people}</span> },
    { key: "code", header: "Our code", hideOnMobile: true, hideWhenEmpty: true, cell: (r) => r.ourCode },
    { key: "phone", header: "Phone", hideOnMobile: true, hideWhenEmpty: true, cell: (r) => phone(r.phone) },
    { key: "email", header: "Email", hideOnMobile: true, hideWhenEmpty: true, cell: (r) => mail(r.email) },
    {
      key: "status", header: "Status",
      cell: (r) => <Badge raw tone={r.status === "active" ? "success" : "neutral"}>{r.status === "active" ? "Active" : "Inactive"}</Badge>,
    },
    ...(canEdit ? [{
      key: "actions", header: <span className="sr-only">Actions</span>, align: "right" as const, className: "relative",
      cell: (r: CompanyRow) => (
        <div onClick={(e) => e.stopPropagation()}>
          <RowActions inline editHref={`/dashboard/companies/${r.id}/edit`} deleteUrl={`/api/companies/${r.id}`} itemLabel="company" itemName={r.name} />
        </div>
      ),
    }] : []),
  ];
  return <DataTable rows={rows} columns={columns} rowKey={(r) => r.id} onRowClick={(r) => router.push(`/dashboard/companies/${r.id}`)} caption="Companies" empty={empty} />;
}

export function PeopleTable({ rows, showCompany = false, empty }: { rows: PersonRow[]; showCompany?: boolean; empty?: React.ReactNode }) {
  const router = useRouter();
  const columns: Column<PersonRow>[] = [
    { key: "name", header: "Employee", cell: (r) => name(`/dashboard/companies/people/${r.id}`, r.name) },
    ...(showCompany ? [{ key: "company", header: "Company", cell: (r: PersonRow) => r.companyName }] : []),
    { key: "designation", header: "Designation", hideWhenEmpty: true, cell: (r) => r.designation },
    { key: "mobile", header: "Mobile", hideWhenEmpty: true, cell: (r) => phone(r.mobile) },
    { key: "email", header: "Email", hideOnMobile: true, hideWhenEmpty: true, cell: (r) => mail(r.email) },
    { key: "branch", header: "Branch", hideOnMobile: true, hideWhenEmpty: true, cell: (r) => r.branch },
    { key: "department", header: "Department", hideOnMobile: true, hideWhenEmpty: true, cell: (r) => r.department },
  ];
  return <DataTable rows={rows} columns={columns} rowKey={(r) => r.id} onRowClick={(r) => router.push(`/dashboard/companies/people/${r.id}`)} caption="Employees" empty={empty} />;
}

/** Who used to work at a company, and where they are now. */
export function LeaversTable({ rows }: { rows: MoveRow[] }) {
  const router = useRouter();
  const columns: Column<MoveRow>[] = [
    { key: "name", header: "Employee", cell: (r) => name(`/dashboard/companies/people/${r.contactId}`, r.personName) },
    { key: "designation", header: "Designation here", hideWhenEmpty: true, cell: (r) => r.designation },
    { key: "when", header: "Was here", cell: (r) => <span className="whitespace-nowrap">{stints(r.fromDate, r.toDate)}</span> },
    { key: "now", header: "Now at", cell: (r) => r.nowAt },
  ];
  return <DataTable rows={rows} columns={columns} rowKey={(r) => r.id} onRowClick={(r) => router.push(`/dashboard/companies/people/${r.contactId}`)} caption="Former employees" />;
}

/** The companies one person has left. */
export function HistoryTable({ rows }: { rows: MoveRow[] }) {
  const columns: Column<MoveRow>[] = [
    { key: "company", header: "Company", cell: (r) => name(`/dashboard/companies/${r.companyId}`, r.companyName) },
    { key: "when", header: "Period", cell: (r) => <span className="whitespace-nowrap">{stints(r.fromDate, r.toDate)}</span> },
    { key: "designation", header: "Designation", hideWhenEmpty: true, cell: (r) => r.designation },
    { key: "department", header: "Department", hideOnMobile: true, hideWhenEmpty: true, cell: (r) => r.department },
    { key: "branch", header: "Branch", hideOnMobile: true, hideWhenEmpty: true, cell: (r) => r.branch },
    { key: "mobile", header: "Mobile", hideOnMobile: true, hideWhenEmpty: true, cell: (r) => phone(r.mobile) },
    { key: "email", header: "Email", hideOnMobile: true, hideWhenEmpty: true, cell: (r) => mail(r.email) },
  ];
  return <DataTable rows={rows} columns={columns} rowKey={(r) => r.id} caption="Company history" />;
}
