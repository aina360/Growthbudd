"use client";

/** Add or edit a company. A new one can be saved with its employees. Checked here with the same rules the API applies. */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, buttonClass } from "@/components/ui/Button";
import { DateField } from "@/components/ui/DateField";
import { Field, FieldSection } from "@/components/ui/Field";
import { FormActions } from "@/components/ui/FormActions";
import { SelectField } from "@/components/ui/SelectField";
import { useToast } from "@/components/ui/Toast";
import { PeopleRows, blankPerson, filledPeople, shownNumbers } from "@/components/company-master/PeopleRows";
import { COMPANY_STATUSES, COMPANY_TYPES, CompanyWithPeopleBody, LIMITS, firstProblem } from "@/lib/company-master/entry";

export type CompanyFormValues = {
  companyType: string; name: string; status: string; ourCode: string; associatedSince: string;
  phone: string; email: string; website: string; address: string; city: string; remarks: string;
};

type Name = keyof CompanyFormValues;

export function CompanyForm({ id, initial, cancelHref }: { id?: string; initial: CompanyFormValues; cancelHref: string }) {
  const router = useRouter();
  const toast = useToast();
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<Name, string>>>({});
  const [saving, setSaving] = useState(false);
  const [people, setPeople] = useState(() => [blankPerson()]);

  const set = (field: Name, value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const payload = id ? values : { ...values, people: filledPeople(people) };
    const parsed = CompanyWithPeopleBody.safeParse(payload);
    if (!parsed.success) {
      const found: Partial<Record<Name, string>> = {};
      for (const issue of parsed.error.issues) found[issue.path[0] as Name] ??= issue.message;
      setErrors(found);
      toast.error(firstProblem(parsed.error, shownNumbers(people)));
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(id ? `/api/companies/${id}` : "/api/companies", {
        method: id ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not save the company.");
      toast.success(id ? "Company updated." : "Company added.");
      router.push(`/dashboard/companies/${body.company.id}`);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the company.");
      setSaving(false);
    }
  };

  const text = (field: Name, label: string, opts: { type?: string; required?: boolean; maxLength?: number; placeholder?: string } = {}) => (
    <Field label={label} required={opts.required} error={errors[field]}>
      {(inputId, describedBy, invalid) => (
        <input
          id={inputId}
          type={opts.type ?? "text"}
          value={values[field]}
          onChange={(e) => set(field, e.target.value)}
          maxLength={opts.maxLength ?? LIMITS.line}
          required={opts.required}
          placeholder={opts.placeholder}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          className="input-base w-full"
        />
      )}
    </Field>
  );

  const area = (field: Name, label: string) => (
    <Field label={label} error={errors[field]} className="sm:col-span-2">
      {(inputId, describedBy, invalid) => (
        <textarea
          id={inputId}
          rows={3}
          value={values[field]}
          onChange={(e) => set(field, e.target.value)}
          maxLength={LIMITS.text}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          className="input-base w-full h-auto py-2"
        />
      )}
    </Field>
  );

  return (
    <form onSubmit={save} noValidate className="space-y-4">
      <FieldSection title="Company">
        <Field label="Type of company" required error={errors.companyType}>
          {(inputId) => (
            <SelectField id={inputId} value={values.companyType} onChange={(e) => set("companyType", e.target.value)}>
              {COMPANY_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </SelectField>
          )}
        </Field>
        {text("name", "Company name", { required: true })}
        {text("ourCode", "Our code with them", { placeholder: "Distributor / agency / broker code" })}
        <Field label="Associated since" error={errors.associatedSince}>
          {(inputId) => (
            <DateField id={inputId} value={values.associatedSince} onChange={(e) => set("associatedSince", e.target.value)} className="w-full" />
          )}
        </Field>
        <Field label="Status">
          {(inputId) => (
            <SelectField id={inputId} value={values.status} onChange={(e) => set("status", e.target.value)}>
              {COMPANY_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </SelectField>
          )}
        </Field>
      </FieldSection>

      <FieldSection title="Contact details">
        {text("phone", "Phone", { type: "tel", maxLength: LIMITS.mobile })}
        {text("email", "Email", { type: "email" })}
        {text("website", "Website / portal")}
        {text("city", "City")}
        {area("address", "Address")}
        {area("remarks", "Remarks")}
      </FieldSection>

      {!id && (
        <FieldSection title="Employees" description="The people who work there. Add as many as you like; you can add more later from the company's page.">
          <div className="sm:col-span-2">
            <PeopleRows rows={people} onChange={setPeople} />
          </div>
        </FieldSection>
      )}

      <FormActions>
        <Link href={cancelHref} className={buttonClass("ghost")}>Cancel</Link>
        <Button type="submit" variant="primary" loading={saving}>{id ? "Save changes" : "Save company"}</Button>
      </FormActions>
    </form>
  );
}
