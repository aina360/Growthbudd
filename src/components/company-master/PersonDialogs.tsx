"use client";

/** Add employees, edit one's details, or record that they have changed company. */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { SelectField } from "@/components/ui/SelectField";
import { useToast } from "@/components/ui/Toast";
import { PeopleRows, blankPerson, filledPeople, shownNumbers } from "@/components/company-master/PeopleRows";
import { DEPARTMENT_SUGGESTIONS, LIMITS, MoveBody, PeopleBody, companyTypeLabel, firstProblem } from "@/lib/company-master/entry";
import { PhoneField } from "@/components/ui/PhoneField";

type Values = Record<string, string>;

/** One dialog: its trigger, its form and the save. */
function FormDialog({
  trigger,
  title,
  description,
  initial,
  submitLabel,
  check,
  url,
  method,
  done,
  onSaved,
  children,
}: {
  trigger: (open: () => void) => React.ReactNode;
  title: string;
  description?: string;
  initial: Values;
  submitLabel: string;
  /** The first problem with the values, or null. */
  check: (v: Values) => string | null;
  url: string;
  method: "POST" | "PATCH";
  done: string;
  onSaved?: (body: any) => void;
  children: (v: Values, set: (k: string, value: string) => void) => React.ReactNode;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Values>(initial);
  const [saving, setSaving] = useState(false);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const problem = check(values);
    if (problem) {
      toast.error(problem);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(values) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not save.");
      toast.success(done);
      setOpen(false);
      onSaved?.(body);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {/* Each opening starts from the record as it is now. */}
      {trigger(() => { setValues(initial); setOpen(true); })}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <form onSubmit={save} noValidate className="mt-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {children(values, (k, value) => setValues((v) => ({ ...v, [k]: value })))}
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" variant="primary" loading={saving}>{submitLabel}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

const input = (
  v: Values,
  set: (k: string, value: string) => void,
  key: string,
  label: string,
  opts: { type?: string; required?: boolean; maxLength?: number; list?: string } = {},
) => (
  <Field label={label} required={opts.required}>
    {(id) => opts.type === "tel" ? (
      <PhoneField id={id} value={v[key] ?? ""} onChange={(value) => set(key, value)} required={opts.required} />
    ) : (
      <input
        id={id}
        type={opts.type ?? "text"}
        list={opts.list}
        value={v[key] ?? ""}
        onChange={(e) => set(key, e.target.value)}
        maxLength={opts.maxLength ?? LIMITS.line}
        required={opts.required}
        className="input-base w-full"
      />
    )}
  </Field>
);

/** Designation, mobile, email, branch and department — the details a person has at one company. */
const jobFields = (v: Values, set: (k: string, value: string) => void) => (
  <>
    {input(v, set, "designation", "Designation")}
    {input(v, set, "mobile", "Mobile number", { type: "tel", maxLength: LIMITS.mobile })}
    {input(v, set, "email", "Email", { type: "email" })}
    {input(v, set, "branch", "Branch")}
    {input(v, set, "department", "Department", { list: "company-departments" })}
    <datalist id="company-departments">
      {DEPARTMENT_SUGGESTIONS.map((d) => <option key={d} value={d} />)}
    </datalist>
  </>
);

const day = (v: Values, set: (k: string, value: string) => void, key: string, label: string, required = false) => (
  <Field label={label} required={required}>
    {(id) => <DateField id={id} value={v[key] ?? ""} onChange={(e) => set(key, e.target.value)} className="w-full" />}
  </Field>
);

const firstIssue = (r: { success: boolean; error?: { issues: Array<{ message: string }> } }) =>
  r.success ? null : r.error?.issues[0]?.message ?? "Check the form.";

export function AddPeopleButton({ companyId, companyName }: { companyId: string; companyName: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState(() => [blankPerson()]);
  const [saving, setSaving] = useState(false);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const payload = { companyId, people: filledPeople(rows) };
    const parsed = PeopleBody.safeParse(payload);
    if (!parsed.success) {
      toast.error(firstProblem(parsed.error, shownNumbers(rows)));
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/company-contacts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not save.");
      toast.success(payload.people.length === 1 ? "Employee added." : `${payload.people.length} employees added.`);
      setOpen(false);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button variant="primary" icon={<Plus className="size-4" aria-hidden />} onClick={() => { setRows([blankPerson()]); setOpen(true); }}>
        Add employees
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Add employees of {companyName}</DialogTitle>
          </DialogHeader>
          <form onSubmit={save} noValidate className="mt-4">
            <PeopleRows rows={rows} onChange={setRows} />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" variant="primary" loading={saving}>Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function EditPersonButton({ id, initial }: { id: string; initial: Values }) {
  return (
    <FormDialog
      trigger={(open) => <Button variant="secondary" icon={<Pencil className="size-4" aria-hidden />} onClick={open}>Edit</Button>}
      title={`Edit ${initial.name}`}
      description="For a move to another company, use Change company — it keeps the history."
      initial={initial}
      submitLabel="Save changes"
      check={(v) => (v.name.trim().length < 2 ? "Employee name is required." : null)}
      url={`/api/company-contacts/${id}`}
      method="PATCH"
      done="Saved."
    >
      {(v, set) => (
        <>
          {input(v, set, "name", "Employee name", { required: true })}
          {jobFields(v, set)}
          {day(v, set, "joinedOn", "At this company since")}
        </>
      )}
    </FormDialog>
  );
}

export function ChangeCompanyButton({
  id, name, currentCompanyId, mobile, email, companies, today,
}: {
  id: string;
  name: string;
  currentCompanyId: string;
  mobile: string;
  email: string;
  companies: Array<{ id: string; name: string; companyType: string }>;
  today: string;
}) {
  const others = companies.filter((c) => c.id !== currentCompanyId);
  return (
    <FormDialog
      trigger={(open) => <Button variant="secondary" icon={<ArrowRightLeft className="size-4" aria-hidden />} onClick={open}>Change company</Button>}
      title={`${name} has changed company`}
      description="Their details at the old company are kept under Company history. Meetings, tasks and notes stay with them."
      // The designation, branch and department are the new job's; the contacts often stay until corrected.
      initial={{ companyId: "", movedOn: today, designation: "", mobile, email, branch: "", department: "" }}
      submitLabel="Change company"
      check={(v) => firstIssue(MoveBody.safeParse(v))}
      url={`/api/company-contacts/${id}/move`}
      method="POST"
      done="Company changed."
    >
      {(v, set) => (
        <>
          <Field label="New company" required hint={others.length ? "Not listed? Add it in Company Master first." : "Add the new company in Company Master first."}>
            {(inputId) => (
              <SelectField id={inputId} value={v.companyId} onChange={(e) => set("companyId", e.target.value)}>
                <option value="">Select a company…</option>
                {others.map((c) => <option key={c.id} value={c.id}>{`${c.name} — ${companyTypeLabel(c.companyType)}`}</option>)}
              </SelectField>
            )}
          </Field>
          {day(v, set, "movedOn", "Date of change", true)}
          {jobFields(v, set)}
        </>
      )}
    </FormDialog>
  );
}
