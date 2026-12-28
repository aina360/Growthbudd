"use client";

/** The New agency / Edit agency form, in a dialog. */

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { Select } from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { AGENCY_LABELS as L, AGENCY_SEGMENTS, AGENCY_STATUSES, AgencyBody } from "@/lib/agencies/entry";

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

export function AgencyDialog({ agency, insurers, trigger }: {
  agency?: AgencyFormValue;
  insurers: string[];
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

  const input = (k: keyof typeof form, label: string, opts: { type?: string; required?: boolean; list?: string } = {}) => (
    <Field label={label} required={opts.required}>
      {(id, describedBy, invalid) => (
        <input
          id={id} aria-describedby={describedBy} aria-invalid={invalid} className="input-base"
          type={opts.type ?? "text"} required={opts.required} list={opts.list}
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
            {input("insurer", L.insurer, { list: "agency-insurers" })}
            <Field label={L.segment}>
              {(id) => (
                <Select
                  id={id} value={form.segment} onChange={set("segment")}
                  options={[{ value: "", label: "Not set" }, ...AGENCY_SEGMENTS.filter((s) => s.value !== "both" || agency?.segment === "both")]}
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
          <datalist id="agency-insurers">
            {insurers.map((i) => <option key={i} value={i} />)}
          </datalist>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="ghost" type="button" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" type="submit" loading={saving}>{agency ? "Save" : "Add agency"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
