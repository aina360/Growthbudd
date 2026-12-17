"use client";

/**
 * The Agency Master list, with Edit and Delete at the end of each row. Someone who
 * may delete also gets tick boxes and the shared selection bar (BulkTable). The
 * page keys this component by the rows shown, so a tick never outlives its row.
 */

import { useCanDelete } from "@/components/common/CanDelete";
import { useRouter } from "next/navigation";
import { Pencil, Trash2 } from "lucide-react";
import { BulkTable, type BulkColumn } from "@/components/common/BulkTable";
import { Badge } from "@/components/ui/Badge";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { useToast } from "@/components/ui/Toast";
import { AGENCY_LABELS as L, segmentLabel } from "@/lib/agencies/entry";
import { AgencyDialog, type AgencyFormValue } from "./AgencyDialog";

export function AgenciesTable({ rows, insurers, canManage, empty }: {
  rows: AgencyFormValue[];
  insurers: string[];
  canManage: boolean;
  empty?: React.ReactNode;
}) {
  const router = useRouter();
  const toast = useToast();
  const canDelete = useCanDelete();

  const remove = async (a: AgencyFormValue) => {
    const ok = await confirmDialog({
      title: `Delete ${a.agencyName}?`,
      message: "It leaves the Agency Master. Policies already saved keep the agency details written on them.",
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!ok) return;
    const res = await fetch(`/api/agencies/${a.id}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error((await res.json().catch(() => ({}))).error ?? "Could not delete the agency.");
      return;
    }
    toast.success("Agency deleted.");
    router.refresh();
  };

  const columns: Column<AgencyFormValue>[] = [
    { key: "name", header: L.agencyName, cell: (r) => <span className="font-medium">{r.agencyName}</span> },
    { key: "code", header: L.agencyCode, hideWhenEmpty: true, cell: (r) => r.agencyCode },
    { key: "insurer", header: L.insurer, hideWhenEmpty: true, cell: (r) => r.insurer },
    { key: "segment", header: L.segment, hideWhenEmpty: true, cell: (r) => segmentLabel(r.segment) },
    { key: "contact", header: L.contactNo, hideWhenEmpty: true, cell: (r) => (r.contactNo ? <span className="whitespace-nowrap tabular-nums">{r.contactNo}</span> : null) },
    { key: "email", header: L.email, hideOnMobile: true, hideWhenEmpty: true, cell: (r) => r.email },
    { key: "status", header: L.status, cell: (r) => <Badge tone={r.isActive ? "success" : "neutral"}>{r.isActive ? "Active" : "Inactive"}</Badge> },
    ...(canManage ? [{
      key: "actions", header: <span className="sr-only">Actions</span>, align: "right" as const, className: "relative",
      cell: (r: AgencyFormValue) => (
        <div className="flex justify-end gap-1">
          <AgencyDialog
            agency={r}
            insurers={insurers}
            trigger={<button type="button" className="btn-icon" aria-label={`Edit ${r.agencyName}`} title="Edit"><Pencil className="size-4" aria-hidden /></button>}
          />
          {canDelete && (
            <button type="button" className="btn-icon" aria-label={`Delete ${r.agencyName}`} title="Delete" onClick={() => remove(r)}>
              <Trash2 className="size-4" aria-hidden />
            </button>
          )}
        </div>
      ),
    }] : []),
  ];

  if (!canManage || !rows.length) {
    return <DataTable rows={rows} columns={columns} rowKey={(r) => r.id} caption="Agencies" empty={empty} />;
  }

  // The same columns for the selectable table: an empty one still drops out.
  const selectable: BulkColumn<AgencyFormValue>[] = columns
    .filter((c) => !c.hideWhenEmpty || rows.some((r, i) => !!c.cell(r, i)))
    .map((c) => {
      const look = `${c.hideOnMobile ? "hidden sm:table-cell " : ""}${c.align === "right" ? "relative text-right" : "text-left"} pr-3`;
      return { key: c.key, header: c.header, render: (r) => c.cell(r, 0), thClass: `${look} py-2 font-medium`, tdClass: `${look} py-2.5` };
    });
  return (
    <BulkTable
      rows={rows}
      columns={selectable}
      endpoint="/api/agencies/bulk"
      actions={[{ kind: "delete", label: "Delete" }]}
      itemLabel="agency"
    />
  );
}
