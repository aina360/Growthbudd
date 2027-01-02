"use client";

/**
 * One block per employee, as many as are needed, saved together. Used on the
 * Add company form and in the company page's "Add employees" dialog.
 */

import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { DEPARTMENT_SUGGESTIONS, LIMITS } from "@/lib/company-master/entry";
import { PhoneField } from "@/components/ui/PhoneField";

const FIELDS = [
  { key: "name", label: "Employee name", type: "text", max: LIMITS.line },
  { key: "designation", label: "Designation", type: "text", max: LIMITS.line },
  { key: "mobile", label: "Mobile number", type: "tel", max: LIMITS.mobile },
  { key: "email", label: "Email", type: "email", max: LIMITS.line },
  { key: "branch", label: "Branch", type: "text", max: LIMITS.line },
  { key: "department", label: "Department", type: "text", max: LIMITS.line },
] as const;

type FieldKey = (typeof FIELDS)[number]["key"];
export type PersonDraft = Record<FieldKey, string> & { key: number };

let next = 0;
export const blankPerson = (): PersonDraft => ({ key: next++, name: "", designation: "", mobile: "", email: "", branch: "", department: "" });

/** The rows someone typed in; an untouched one is not an employee. */
export const filledPeople = (rows: PersonDraft[]): PersonDraft[] => rows.filter((r) => FIELDS.some((f) => r[f.key].trim()));

/** The number each filled row shows on screen, so a message names the right block. */
export const shownNumbers = (rows: PersonDraft[]): number[] => filledPeople(rows).map((r) => rows.indexOf(r) + 1);

export function PeopleRows({ rows, onChange }: { rows: PersonDraft[]; onChange: (rows: PersonDraft[]) => void }) {
  const set = (key: number, field: FieldKey, value: string) => onChange(rows.map((r) => (r.key === key ? { ...r, [field]: value } : r)));

  return (
    <div className="space-y-3">
      {rows.map((row, i) => (
        <div key={row.key} role="group" aria-label={`Employee ${i + 1}`} className="rounded-md border p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-sm font-medium">Employee {i + 1}</span>
            {rows.length > 1 && (
              <button type="button" className="btn-icon" aria-label={`Remove employee ${i + 1}`} onClick={() => onChange(rows.filter((r) => r.key !== row.key))}>
                <Trash2 className="size-4" aria-hidden />
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {FIELDS.map((f) => (
              <Field key={f.key} label={f.label}>
                {(id) => f.key === "mobile" ? (
                  <PhoneField id={id} value={row.mobile} onChange={(v) => set(row.key, "mobile", v)} />
                ) : (
                  <input
                    id={id}
                    type={f.type}
                    list={f.key === "department" ? "company-row-departments" : undefined}
                    value={row[f.key]}
                    onChange={(e) => set(row.key, f.key, e.target.value)}
                    maxLength={f.max}
                    className="input-base w-full"
                  />
                )}
              </Field>
            ))}
          </div>
        </div>
      ))}
      <datalist id="company-row-departments">
        {DEPARTMENT_SUGGESTIONS.map((d) => <option key={d} value={d} />)}
      </datalist>
      <Button type="button" variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => onChange([...rows, blankPerson()])}>
        Add another employee
      </Button>
    </div>
  );
}
