"use client";

/**
 * Add or edit a courier. The Courier Type decides which details are asked
 * (sender or recipient) and which statuses are offered. Checked here with the
 * same rules the API applies.
 */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PenLine, Users } from "lucide-react";
import { InvestorLookup, type Investor } from "@/components/common/InvestorLookup";
import { Button, buttonClass } from "@/components/ui/Button";
import { DateField } from "@/components/ui/DateField";
import { Field, FieldSection } from "@/components/ui/Field";
import { FormActions } from "@/components/ui/FormActions";
import { SelectField } from "@/components/ui/SelectField";
import { useToast } from "@/components/ui/Toast";
import {
  COURIER_CATEGORIES, COURIER_LABELS, COURIER_LIMITS, COURIER_STATUSES, COURIER_TYPES, CourierBody, DEFAULT_STATUS,
  PAYMENT_MODES, optionLabel, type CourierField, type CourierType, type Option,
} from "@/lib/couriers/entry";
import { PhoneField } from "@/components/ui/PhoneField";

export type CourierFormValues = Record<CourierField, string>;

type Party = "sender" | "recipient";
type PartyKind = "client" | "other";
/** The client picked as sender / recipient; "" = none. */
export type CourierClients = Record<Party, string>;
const NO_CLIENTS: CourierClients = { sender: "", recipient: "" };

type Errors = Partial<Record<CourierField, string>>;

export function CourierForm({
  id,
  initial,
  initialClients = NO_CLIENTS,
  cancelHref,
}: {
  /** The courier being edited; absent when adding one. */
  id?: string;
  initial: CourierFormValues;
  initialClients?: CourierClients;
  cancelHref: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [values, setValues] = useState<CourierFormValues>(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [clients, setClients] = useState<CourierClients>(initialClients);
  // A new courier starts on Client; one saved without a client opens as Other.
  const [kinds, setKinds] = useState<Record<Party, PartyKind>>({
    sender: initialClients.sender || !id || initial.courierType !== "inward" ? "client" : "other",
    recipient: initialClients.recipient || !id || initial.courierType !== "outward" ? "client" : "other",
  });
  const type = values.courierType as CourierType;
  const inward = type === "inward";

  const set = (field: CourierField, value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  /** A status the new type does not have becomes that type's starting one. */
  const setType = (next: CourierType) => {
    setValues((v) => ({
      ...v,
      courierType: next,
      status: COURIER_STATUSES[next].some((s) => s.value === v.status) ? v.status : DEFAULT_STATUS[next],
    }));
    setErrors({});
  };

  /** Name, mobile and email as one person's: filled from a client, or cleared. */
  const fillParty = (party: Party, name: string, mobile: string, email: string) => {
    setValues((v) => ({ ...v, [`${party}Name`]: name, [`${party}Mobile`]: mobile, [`${party}Email`]: email }));
    setErrors((e) => ({ ...e, [`${party}Name`]: undefined, [`${party}Mobile`]: undefined, [`${party}Email`]: undefined }));
  };

  const pickClient = (party: Party, clientId: string, record?: Investor) => {
    setClients((c) => ({ ...c, [party]: clientId }));
    fillParty(party, record?.name ?? "", record?.phone ?? "", record?.email ?? "");
  };

  const chooseKind = (party: Party, next: PartyKind) => {
    if (next === kinds[party]) return;
    setKinds((k) => ({ ...k, [party]: next }));
    // A client's details do not stay behind under Other, and what was typed
    // under Other is not kept under a client picker that hides the name.
    if (next === "client" || clients[party]) fillParty(party, "", "", "");
    setClients((c) => ({ ...c, [party]: "" }));
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = CourierBody.safeParse({ ...values, senderInvestorId: clients.sender, recipientInvestorId: clients.recipient });
    const found: Errors = {};
    if (!parsed.success) {
      for (const issue of parsed.error.issues) found[issue.path[0] as CourierField] ??= issue.message;
    }
    setErrors(found);
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? "Check the form.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(id ? `/api/couriers/${id}` : "/api/couriers", {
        method: id ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not save the courier.");
      toast.success(id ? "Courier updated." : "Courier recorded.");
      router.push(`/dashboard/couriers/${body.courier.id}`);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the courier.");
      setSaving(false);
    }
  };

  const text = (field: CourierField, kind: "text" | "email" | "tel" = "text", opts: { required?: boolean; maxLength?: number; inputMode?: "decimal" } = {}) => (
    <Field label={COURIER_LABELS[field]} required={opts.required} error={errors[field]}>
      {(inputId, describedBy, invalid) => kind === "tel" ? (
        <PhoneField id={inputId} value={values[field]} onChange={(v) => set(field, v)} required={opts.required} aria-describedby={describedBy} aria-invalid={invalid} />
      ) : (
        <input
          id={inputId}
          type={kind}
          inputMode={opts.inputMode}
          value={values[field]}
          onChange={(e) => set(field, e.target.value)}
          maxLength={opts.maxLength ?? COURIER_LIMITS.line}
          required={opts.required}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          className="input-base w-full"
        />
      )}
    </Field>
  );

  const area = (field: CourierField) => (
    <Field label={COURIER_LABELS[field]} error={errors[field]} className="sm:col-span-2">
      {(inputId, describedBy, invalid) => (
        <textarea
          id={inputId}
          rows={3}
          value={values[field]}
          onChange={(e) => set(field, e.target.value)}
          maxLength={COURIER_LIMITS.text}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          className="input-base w-full h-auto py-2"
        />
      )}
    </Field>
  );

  const day = (field: CourierField, required = false) => (
    <Field label={COURIER_LABELS[field]} required={required} error={errors[field]}>
      {(inputId) => <DateField id={inputId} value={values[field]} onChange={(e) => set(field, e.target.value)} className="w-full" />}
    </Field>
  );

  const pick = (field: CourierField, options: Option[], blank?: string, required = false) => (
    <Field label={COURIER_LABELS[field]} required={required} error={errors[field]}>
      {(inputId) => (
        <SelectField id={inputId} value={values[field]} onChange={(e) => set(field, e.target.value)}>
          {blank !== undefined && <option value="">{blank}</option>}
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </SelectField>
      )}
    </Field>
  );

  const initialType = initial.courierType as CourierType;

  /** Client / Other, then the name: searched in Clients, or typed. */
  const who = (party: Party) => {
    const name: CourierField = `${party}Name`;
    return (
      <>
        <div className="sm:col-span-2">
          <div className="inline-flex gap-1 rounded-lg border border-border bg-secondary/40 p-1" role="radiogroup" aria-label={`${party === "sender" ? "Sender" : "Recipient"} is`}>
            {([["client", "Client", Users], ["other", "Other", PenLine]] as const).map(([k, label, Icon]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kinds[party] === k}
                onClick={() => chooseKind(party, k)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                  kinds[party] === k ? "bg-card shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="size-3.5" /> {label}
              </button>
            ))}
          </div>
        </div>
        {kinds[party] === "other" ? text(name) : (
          <Field label={COURIER_LABELS[name]} error={errors[name]}>
            {() => (
              <InvestorLookup
                value={clients[party] || null}
                displayName={values[name] || null}
                onSelect={(clientId, _name, _kind, record) => pickClient(party, clientId, record)}
                onClear={() => pickClient(party, "")}
                placeholder="Search clients by name, PAN or phone…"
              />
            )}
          </Field>
        )}
      </>
    );
  };

  return (
    <form onSubmit={save} noValidate className="space-y-4">
      <FieldSection title="Courier Information">
        <Field
          label={COURIER_LABELS.courierType}
          required
          error={errors.courierType}
          hint={id && type !== initialType
            ? `Saving removes the ${optionLabel(COURIER_TYPES, initialType)?.toLowerCase()} details entered earlier.`
            : undefined}
        >
          {(inputId) => (
            <SelectField id={inputId} value={type} onChange={(e) => setType(e.target.value as CourierType)}>
              {COURIER_TYPES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </SelectField>
          )}
        </Field>
        {day("courierDate", true)}
        {text("courierCompany")}
        {text("trackingNumber")}
        {pick("status", COURIER_STATUSES[type], undefined, true)}
        {pick("category", COURIER_CATEGORIES, "Not specified")}
        {values.category === "other" && text("categoryOther", "text", { required: true })}
        {area("description")}
        {area("remarks")}
      </FieldSection>

      {inward ? (
        <FieldSection title="Sender Details">
          {who("sender")}
          {text("senderCompany")}
          {text("senderMobile", "tel", { maxLength: COURIER_LIMITS.mobile })}
          {text("senderEmail", "email")}
          {area("senderAddress")}
          {day("receivedDate")}
        </FieldSection>
      ) : (
        <FieldSection title="Recipient Details">
          {who("recipient")}
          {text("recipientCompany")}
          {text("recipientMobile", "tel", { maxLength: COURIER_LIMITS.mobile })}
          {text("recipientEmail", "email")}
          {area("recipientAddress")}
          {day("dispatchDate")}
          {day("deliveredDate")}
          {text("courierCharges", "text", { inputMode: "decimal", maxLength: 16 })}
          {pick("paymentMode", PAYMENT_MODES, "Not specified")}
        </FieldSection>
      )}

      <FormActions>
        <Link href={cancelHref} className={buttonClass("ghost")}>Cancel</Link>
        <Button type="submit" variant="primary" loading={saving}>{id ? "Save changes" : "Save courier"}</Button>
      </FormActions>
    </form>
  );
}
