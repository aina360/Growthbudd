"use client";

/** The three sections of the Company master, with search, add, rename and delete. */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useCanDelete } from "@/components/common/CanDelete";
import { InlineEmpty } from "@/components/common/EmptyState";
import { Button } from "@/components/ui/Button";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { useToast } from "@/components/ui/Toast";
import { COMPANY_SECTIONS, sectionLabel, type Company, type CompanySection } from "@/lib/product-companies/entry";
import { CompanyDialog } from "./CompanyDialog";

export function CompanyMasterList({ companies, canManage }: { companies: Company[]; canManage: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const canDelete = useCanDelete();
  const [section, setSection] = useState<CompanySection>("life");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<Company | null>(null);

  const q = query.trim().toLowerCase();
  const rows = companies.filter((c) => c.section === section && (!q || c.name.toLowerCase().includes(q)));

  const remove = async (c: Company) => {
    const ok = await confirmDialog({
      title: `Delete ${c.name}?`,
      message: "It is no longer offered in any company list. Agencies, policies and claims that already name it keep the name.",
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!ok) return;
    const res = await fetch(`/api/product-companies/${c.id}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error((await res.json().catch(() => ({}))).error ?? "Could not delete the company.");
      return;
    }
    toast.success("Company deleted.");
    router.refresh();
  };

  const columns: Column<Company>[] = [
    { key: "name", header: "Company name", cell: (c) => c.name },
    ...(canManage ? [{
      key: "actions", header: <span className="sr-only">Actions</span>, align: "right" as const, className: "relative",
      cell: (c: Company) => (
        <div className="flex justify-end gap-1">
          <button type="button" className="btn-icon" aria-label={`Rename ${c.name}`} title="Rename" onClick={() => setRenaming(c)}>
            <Pencil className="size-4" aria-hidden />
          </button>
          {canDelete && (
            <button type="button" className="btn-icon" aria-label={`Delete ${c.name}`} title="Delete" onClick={() => remove(c)}>
              <Trash2 className="size-4" aria-hidden />
            </button>
          )}
        </div>
      ),
    }] : []),
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex max-w-full overflow-x-auto rounded-lg border border-border bg-secondary/60 p-0.5" role="group" aria-label="Section">
          {COMPANY_SECTIONS.map((s) => (
            <button
              key={s.value} type="button" aria-pressed={section === s.value} onClick={() => setSection(s.value)}
              className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${section === s.value ? "bg-card shadow-sm" : "text-muted-foreground"}`}
            >
              {s.label} <span className="tabular-nums text-muted-foreground">{companies.filter((c) => c.section === s.value).length}</span>
            </button>
          ))}
        </div>
        {canManage && (
          <Button variant="primary" icon={<Plus className="size-4" aria-hidden />} onClick={() => setAdding(true)}>
            Add company
          </Button>
        )}
      </div>

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="search" aria-label="Search companies" className="input-base w-full pl-9"
          placeholder="Search companies…" value={query} onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <DataTable
        rows={rows}
        columns={columns}
        rowKey={(c) => c.id}
        caption={`${sectionLabel(section)} companies`}
        empty={<InlineEmpty message={q ? "No company matches the search." : `No ${sectionLabel(section)} companies yet.`} />}
      />

      <CompanyDialog
        open={adding}
        onOpenChange={setAdding}
        sections={COMPANY_SECTIONS.map((s) => s.value)}
        defaultSection={section}
        onSaved={(c) => { setSection(c.section); setQuery(""); router.refresh(); }}
      />
      <CompanyDialog
        open={!!renaming}
        onOpenChange={(o) => { if (!o) setRenaming(null); }}
        company={renaming ?? undefined}
        sections={[section]}
        defaultSection={section}
        onSaved={() => router.refresh()}
      />
    </div>
  );
}
