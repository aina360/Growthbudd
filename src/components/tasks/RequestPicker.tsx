"use client";

/**
 * "What kind of task?" — General · Financial · Non-financial (· Insurance, for a
 * firm with the insuranceTasks flag) — and, for a non-financial or insurance
 * request, the request and only what it needs: which KYC, a premium, a policy
 * or folio number, the mode. Financial requests are rows in RequestTable.
 * The list, the fields and the starting checklists are lib/tasks/request-types.
 *
 * Controlled: the New task form owns the state and decides what a change
 * means for the title and the checklist.
 */

import { ThemeSelect } from "@/components/ui/ThemeSelect";
import { CATEGORY_LABEL, REQUEST_TYPE_BY_KEY, fieldLabel, requestTypesFor, type TaskCategory } from "@/lib/tasks/request-types";

export type RequestValues = {
  amount: string;
  folio: string;
  mode: "" | "online" | "offline";
  /** KYC / KYC update only: which KYC the client will do. */
  kycMode: "" | "online" | "physical";
};

/** The two ways a client's KYC is done (the task says which). */
export const KYC_MODES: Array<{ key: "online" | "physical"; label: string; hint: string }> = [
  { key: "online", label: "Online KYC", hint: "e-KYC via Aadhaar OTP / DigiLocker" },
  { key: "physical", label: "Physical KYC", hint: "In-person verification (IPV)" },
];

export const EMPTY_REQUEST: RequestValues = { amount: "", folio: "", mode: "", kycMode: "" };

/** Parse a typed rupee / unit figure ("5,00,000" → 500000); null when blank or bad. */
export const num = (s: string): number | null => {
  const t = s.replace(/,/g, "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const CATEGORIES: Array<[TaskCategory, string]> = [
  ["general", "General"],
  ["financial", "Financial"],
  ["non_financial", "Non-financial"],
  ["insurance", "Insurance"],
];

export function TaskTypeChips({
  category,
  onCategory,
  insurance = false,
}: {
  category: TaskCategory;
  onCategory: (c: TaskCategory) => void;
  /** Offer the Insurance category (the firm's insuranceTasks flag). */
  insurance?: boolean;
}) {
  return (
    <div>
      <div className="mb-1 text-xs font-medium">Type of task</div>
      <div className="inline-flex gap-0.5 rounded-lg border border-border bg-card p-0.5" role="radiogroup" aria-label="Type of task">
        {CATEGORIES.filter(([key]) => key !== "insurance" || insurance || category === "insurance").map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={category === key}
            onClick={() => onCategory(key)}
            className={`rounded-md px-3 py-1 text-xs font-medium transition ${
              category === key ? "bg-primary text-primary-foreground" : "hover:bg-secondary"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function RequestPicker({
  category,
  requestKey,
  values,
  onRequest,
  onKycMode,
  onValues,
  more = false,
}: {
  /** The firm's moreServiceTypes flag: the longer service list. */
  more?: boolean;
  category: Exclude<TaskCategory, "general">;
  requestKey: string;
  values: RequestValues;
  onRequest: (key: string) => void;
  /** Called when the KYC mode buttons are used, so the form can retitle the task. */
  onKycMode: (mode: "online" | "physical") => void;
  onValues: (v: RequestValues) => void;
}) {
  const req = requestKey ? REQUEST_TYPE_BY_KEY[requestKey] : undefined;
  const set = <K extends keyof RequestValues>(k: K, v: RequestValues[K]) => onValues({ ...values, [k]: v });

  return (
    <div className="space-y-3 rounded-lg border border-border bg-secondary/30 p-3">
      <label className="block">
        <div className="mb-1 text-xs font-medium">
          {CATEGORY_LABEL[category]} request <span className="text-destructive">*</span>
        </div>
        <ThemeSelect
          value={requestKey}
          onChange={onRequest}
          options={[["", "Select a request…"], ...requestTypesFor(category, more).map((r) => [r.key, r.label] as [string, string])]}
        />
      </label>

      {req?.key === "kyc_renewal" && (
        <div role="radiogroup" aria-label="Which KYC">
          <div className="mb-1 text-xs font-medium">
            Which KYC? <span className="text-destructive">*</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {KYC_MODES.map((m) => {
              const on = values.kycMode === m.key;
              return (
                <button
                  key={m.key}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => onKycMode(m.key)}
                  className={`rounded-lg border px-3 py-2 text-left transition ${
                    on ? "border-primary bg-primary/10" : "border-border bg-card hover:bg-secondary"
                  }`}
                >
                  <div className="text-sm font-semibold">{m.label}</div>
                  <div className="text-2xs text-muted-foreground">{m.hint}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {req && req.fields.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {req.fields.includes("amount") && (
            <label className="block">
              <div className="mb-1 text-xs font-medium">{fieldLabel("amount", req)}</div>
              <input value={values.amount} onChange={(e) => set("amount", e.target.value)} inputMode="decimal" placeholder="e.g. 25000" className="input-base" />
            </label>
          )}
          {req.fields.includes("folio") && (
            <label className="block">
              <div className="mb-1 text-xs font-medium">{fieldLabel("folio", req)}</div>
              <input value={values.folio} onChange={(e) => set("folio", e.target.value)} maxLength={60} placeholder={fieldLabel("folio", req)} className="input-base" />
            </label>
          )}
          {req.fields.includes("mode") && (
            <label className="block">
              <div className="mb-1 text-xs font-medium">{fieldLabel("mode", req)}</div>
              <ThemeSelect
                value={values.mode}
                onChange={(v) => set("mode", v as RequestValues["mode"])}
                options={[["", "Not set"], ["online", "Online"], ["offline", "Offline (physical form)"]]}
              />
            </label>
          )}
        </div>
      )}

      {req && (
        <p className="text-2xs text-muted-foreground">
          {req.checklist.length > 0
            ? `Adds ${req.checklist.length} sub-tasks for this request under More options — edit them as you need.`
            : "Add sub-tasks under More options if you need them."}
        </p>
      )}
    </div>
  );
}
