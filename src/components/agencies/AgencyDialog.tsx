"use client";

/**
 * The New agency / Edit agency form, in a dialog. The Insurance Company is
 * picked from Settings → Company master, in the section of the Type of Company.
 */

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { Select } from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { AGENCY_LABELS as L, AGENCY_SEGMENTS, AGENCY_STATUSES, AgencyBody } from "@/lib/agencies/entry";
import { CompanyDialog } from "@/components/product-companies/CompanyDialog";
import { CompanyLookup } from "@/components/product-companies/CompanyLookup";
import { sectionsForType, type Company, type CompanySection } from "@/lib/product-companies/entry";

export type AgencyFormValue = {
  id: string;
  agencyName: string;
  agencyCode: string | null;
  insurer: string | null;
  segment: string | null;
  contactNo: string | null;
  email: string | null;
  isActive: boolean;
  remarks: string | null;
};

const blank = (a?: AgencyFormValue) => ({
  agencyName: a?.agencyName ?? "",
  agencyCode: a?.agencyCode ?? "",
  insurer: a?.insurer ?? "",
  segment: a?.segment ?? "",
  contactNo: a?.contactNo ?? "",
  email: a?.email ?? "",
  status: a && !a.isActive ? "inactive" : "active",
  remarks: a?.remarks ?? "",
});

export function AgencyDialog({ agency, trigger }: {
  agency?: AgencyFormValue;
  /** The button that opens it. Left out: "New agency" — a server page must not build it. */
  trigger?: ReactNode;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(() => blank(agency));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const [companies, setCompanies] = useState<Company[]>([]);
  const [adding, setAdding] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    fetch("/api/product-companies")
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const j = await r.json();
        if (live) setCompanies(j.companies);
      })
      .catch(() => { if (live) setError("Could not load the Company master. Close this and try again."); });
    return () => { live = false; };
  }, [open]);

  const sections = sectionsForType(form.segment);
  const namesIn = (list: CompanySection[]) => [...new Set(companies.filter((c) => list.includes(c.section)).map((c) => c.name))];

  // A company of the old section does not carry over to another Type of Company.
  const setType = (segment: string) =>
    setForm((f) => {
      const next = sectionsForType(segment);
      const known = companies.filter((c) => c.name.toLowerCase() === f.insurer.toLowerCase());
      const keep = !next.length || !known.length || known.some((c) => next.includes(c.section));
      return { ...f, segment, insurer: keep ? f.insurer : "" };
    });

  const onOpenChange = (next: boolean) => {
    if (next) { setForm(blank(agency)); setError(null); }
    setOpen(next);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const { status, ...rest } = form;
    const body = { ...rest, isActive: status !== "inactive" };
    const parsed = AgencyBody.safeParse(body);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? "Check the form"); return; }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(agency ? `/api/agencies/${agency.id}` : "/api/agencies", {
        method: agency ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Could not save the agency.");
      toast.success(agency ? "Agency saved." : "Agency added.");
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the agency.");
    } finally {
      setSaving(false);
    }
  };

  const input = (k: keyof typeof form, label: string, opts: { type?: string; required?: boolean } = {}) => (
    <Field label={label} required={opts.required}>
      {(id, describedBy, invalid) => (
        <input
          id={id} aria-describedby={describedBy} aria-invalid={invalid} className="input-base"
          type={opts.type ?? "text"} required={opts.required}
          value={form[k]} onChange={(e) => set(k)(e.target.value)}
        />
      )}
    </Field>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        {trigger ?? <Button variant="primary" icon={<Plus className="size-4" aria-hidden />}>New agency</Button>}
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{agency ? "Edit agency" : "New agency"}</DialogTitle>
          <DialogDescription>Only the agency name is required.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} noValidate className="mt-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {input("agencyName", L.agencyName, { required: true })}
            {input("agencyCode", L.agencyCode)}
            <Field label={L.segment}>
              {(id) => (
                <Select
                  id={id} value={form.segment} onChange={setType}
                  options={[{ value: "", label: "Not set" }, ...AGENCY_SEGMENTS.filter((s) => s.value !== "both" || agency?.segment === "both")]}
                />
              )}
            </Field>
            <Field label={L.insurer}>
              {(id) => (
                <CompanyLookup
                  id={id} value={form.insurer} options={namesIn(sections)}
                  onChange={set("insurer")} onAdd={setAdding}
                  disabled={!sections.length}
                  placeholder={sections.length ? "Choose a company" : "Choose the Type of Company first"}
                />
              )}
            </Field>
            {input("contactNo", L.contactNo, { type: "tel" })}
            {input("email", L.email, { type: "email" })}
            <Field label={L.status}>
              {(id) => <Select id={id} value={form.status} onChange={set("status")} options={AGENCY_STATUSES} />}
            </Field>
          </div>
          {input("remarks", L.remarks)}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="ghost" type="button" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" type="submit" loading={saving}>{agency ? "Save" : "Add agency"}</Button>
          </DialogFooter>
        </form>
        {sections.length > 0 && (
          <CompanyDialog
            open={adding !== null}
            onOpenChange={(o) => { if (!o) setAdding(null); }}
            sections={sections}
            defaultSection={sections[0]}
            defaultName={adding ?? ""}
            onSaved={(c) => {
              setCompanies((list) => [...list, c].sort((a, b) => a.name.localeCompare(b.name)));
              set("insurer")(c.name);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
