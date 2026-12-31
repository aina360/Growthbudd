"use client";

/**
 * Add or rename a company of the Company master, in a popup. Used on the
 * Company master page and, over a form, from its company lookup.
 */
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { Select } from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { CompanyBody, sectionLabel, type Company, type CompanySection } from "@/lib/product-companies/entry";

export function CompanyDialog({ open, onOpenChange, company, sections, defaultSection, defaultName = "", onSaved }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Given: rename this one. Left out: add a new one. */
  company?: Company;
  /** The sections a new company may be added to. */
  sections: CompanySection[];
  defaultSection: CompanySection;
  defaultName?: string;
  onSaved: (company: Company) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [section, setSection] = useState<CompanySection>(defaultSection);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Start afresh each time it opens.
  useEffect(() => {
    if (!open) return;
    setName(company?.name ?? defaultName);
    setSection(company?.section ?? defaultSection);
    setError(null);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    // This popup can sit over another form; React would hand it the submit too.
    e.stopPropagation();
    const parsed = CompanyBody.safeParse({ name, section });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? "Check the form"); return; }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(company ? `/api/product-companies/${company.id}` : "/api/product-companies", {
        method: company ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(company ? { name: parsed.data.name } : parsed.data),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? "Could not save the company.");
      const renamed = company && json.agencies > 0 ? ` ${json.agencies} agenc${json.agencies === 1 ? "y" : "ies"} updated.` : "";
      toast.success(company ? `Company saved.${renamed}` : "Company added.");
      onOpenChange(false);
      onSaved(json.company);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the company.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{company ? "Rename company" : "Add company"}</DialogTitle>
          <DialogDescription>
            {company
              ? "Agencies in the Agency Master that use this name are updated. Saved policies are not changed."
              : "It will be offered wherever an insurance company is picked."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={save} noValidate className="mt-4 space-y-3">
          <Field label="Section" required>
            {(id) => (
              <Select
                id={id} value={section} disabled={!!company || sections.length < 2}
                onChange={(v) => setSection(v as CompanySection)}
                options={(company ? [company.section] : sections).map((s) => ({ value: s, label: sectionLabel(s) }))}
              />
            )}
          </Field>
          <Field label="Company name" required>
            {(id, describedBy, invalid) => (
              <input
                id={id} aria-describedby={describedBy} aria-invalid={invalid} className="input-base"
                autoFocus maxLength={150} value={name} onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="ghost" type="button" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button variant="primary" type="submit" loading={saving}>{company ? "Save" : "Add company"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
