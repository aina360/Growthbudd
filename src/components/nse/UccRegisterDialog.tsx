"use client";

/**
 * Register the client on NSE MF Invest (a new UCC). The form opens filled
 * from the client master; every coded field is a dropdown so a wrong default
 * is fixed before it is sent. The full bank account number is typed here once
 * (the CRM only keeps it masked) and stored masked after sending. On success
 * the code is linked, FATCA filed for an individual / minor / NRI, and NSE's
 * activation link can be copied or sent to the client.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy, Mail, MessageCircle, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Field } from "@/components/ui/Field";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { useToast } from "@/components/ui/Toast";
import {
  COUNTRIES,
  FATCA_INCOME_SLABS,
  FATCA_WEALTH_SOURCES,
  UCC_ACCOUNT_TYPES,
  UCC_DECLARATIONS,
  UCC_GUARDIAN_RELATIONS,
  UCC_ID_TYPES,
  UCC_KYC_TYPES,
  UCC_OCCUPATIONS,
  UCC_RELATIONS,
  UCC_STATES,
  UCC_TAX_STATUSES,
  emptyPerson,
  taxStatusKind,
  uccStepOf,
  validateUcc,
  type UccForm,
  type UccNominee,
  type UccPerson,
  type UccStep,
} from "@/lib/nse/ucc";
import { copyText, post, todayIso } from "./nse-ui";

type Reg = { id: string; clientCode: string; status: string; remark: string | null; fatcaStatus: string; fatcaRemark: string | null; authLink: string | null };

function Select({ id, value, onChange, options, blank }: { id: string; value: string; onChange: (v: string) => void; options: readonly (readonly [string, string, ...unknown[]])[]; blank?: string }) {
  return (
    <select id={id} className="input-base w-full" value={value} onChange={(e) => onChange(e.target.value)}>
      {blank !== undefined && <option value="">{blank}</option>}
      {options.map(([c, l]) => (
        <option key={c} value={c}>
          {l}
        </option>
      ))}
    </select>
  );
}

function Text({ id, value, onChange, upper, mono, inputMode }: { id: string; value: string; onChange: (v: string) => void; upper?: boolean; mono?: boolean; inputMode?: "numeric" | "email" | "tel" }) {
  return (
    <input
      id={id}
      className={`input-base w-full${mono ? " font-mono" : ""}`}
      value={value}
      inputMode={inputMode}
      autoComplete="off"
      onChange={(e) => onChange(upper ? e.target.value.toUpperCase() : e.target.value)}
    />
  );
}

function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <fieldset className="space-y-3 border-t pt-4 first:border-t-0 first:pt-0">
      <div className="flex items-center justify-between gap-2">
        <legend className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</legend>
        {aside}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

function PersonFields({ who, p, set, contact }: { who: string; p: UccPerson; set: (p: UccPerson) => void; contact: boolean }) {
  const up = (k: keyof UccPerson) => (v: string) => set({ ...p, [k]: v });
  return (
    <>
      <Field label={`${who} first name`} required>
        {(id) => <Text id={id} value={p.firstName} onChange={up("firstName")} upper />}
      </Field>
      <Field label="Middle name" optional>
        {(id) => <Text id={id} value={p.middleName} onChange={up("middleName")} upper />}
      </Field>
      <Field label="Last name" optional>
        {(id) => <Text id={id} value={p.lastName} onChange={up("lastName")} upper />}
      </Field>
      <Field label="Date of birth" required>
        {(id) => <DateField id={id} className="input-base w-full" value={p.dob} max={todayIso()} onChange={(e) => up("dob")(e.target.value)} />}
      </Field>
      <Field label="PAN" required>
        {(id) => <Text id={id} value={p.pan} onChange={up("pan")} upper mono />}
      </Field>
      <Field label="KYC">
        {(id) => <Select id={id} value={p.kycType} onChange={up("kycType")} options={UCC_KYC_TYPES} />}
      </Field>
      {p.kycType === "C" && (
        <Field label="CKYC number" required>
          {(id) => <Text id={id} value={p.ckyc} onChange={(v) => up("ckyc")(v.replace(/\D/g, "").slice(0, 14))} mono inputMode="numeric" />}
        </Field>
      )}
      {contact && (
        <>
          <Field label="Email" required>
            {(id) => <Text id={id} value={p.email} onChange={up("email")} inputMode="email" />}
          </Field>
          <Field label="Whose email">
            {(id) => <Select id={id} value={p.emailDecl} onChange={up("emailDecl")} options={UCC_DECLARATIONS} />}
          </Field>
          <Field label="Mobile" required>
            {(id) => <Text id={id} value={p.mobile} onChange={(v) => up("mobile")(v.replace(/\D/g, "").slice(-10))} mono inputMode="tel" />}
          </Field>
          <Field label="Whose mobile">
            {(id) => <Select id={id} value={p.mobileDecl} onChange={up("mobileDecl")} options={UCC_DECLARATIONS} />}
          </Field>
        </>
      )}
    </>
  );
}

const newNominee = (): UccNominee => ({
  name: "", relation: "", sharePct: 100, dob: "", minor: false, guardianName: "", guardianPan: "", idType: "1", idNumber: "",
  email: "", mobile: "", sameAddress: true, address1: "", city: "", pincode: "", country: "INDIA",
});

export function UccRegisterDialog({ investorId, onClose, onSaved }: { investorId: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const [form, setForm] = useState<UccForm | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [last, setLast] = useState<Reg | null>(null);
  const [done, setDone] = useState<Reg | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<UccStep>("client");
  // A step's mistakes are listed once it has been tried, not while it is first filled.
  const [tried, setTried] = useState<UccStep[]>([]);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
  }, [step]);
  useEffect(() => {
    void (async () => {
      const res = await fetch(`/api/investors/${investorId}/nse/ucc/register`, { cache: "no-store" }).catch(() => null);
      const j = await res?.json().catch(() => ({}));
      if (!res?.ok) return setLoadError(j?.error ?? "Could not prepare the form. Close it and try again.");
      setForm(j.form);
      setLast(j.last);
    })();
  }, [investorId]);

  if (loadError) {
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Register on NSE</DialogTitle>
          </DialogHeader>
          <p className="mt-3 text-sm text-destructive">{loadError}</p>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  if (done) {
    const registered = done.status === "registered";
    const send = async (channel: "email" | "whatsapp") => {
      const { ok, j } = await post(`/api/investors/${investorId}/nse/ucc/register`, { action: "send", regId: done.id, channel });
      if (!ok) return toast.error(j.error ?? "Could not send");
      if (j.sent) toast.success(j.message);
      else if (channel === "whatsapp" && j.waMeUrl) window.open(j.waMeUrl, "_blank", "noopener");
      else toast.error(j.message);
    };
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{registered ? `Registered — UCC ${done.clientCode}` : "Not registered"}</DialogTitle>
          </DialogHeader>
          <div className="mt-3 space-y-3 text-sm">
            {!registered && <p className="text-destructive">{done.remark ?? "NSE did not register the client."}</p>}
            {registered && (
              <>
                <p>The code is linked to the client.</p>
                <p className="flex items-center gap-2">
                  FATCA:{" "}
                  {done.fatcaStatus === "filed" ? <Badge tone="success">Filed</Badge> : done.fatcaStatus === "failed" ? <Badge tone="danger">Not filed</Badge> : <Badge tone="neutral">File on NSE</Badge>}
                  {done.fatcaRemark && <span className="text-xs text-muted-foreground">{done.fatcaRemark}</span>}
                </p>
                {done.authLink ? (
                  <div className="space-y-2">
                    <p>The client approves the account on NSE&apos;s link. It works for 10 working days, and orders go through only after it.</p>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" icon={<Copy className="size-4" aria-hidden />} onClick={async () => ((await copyText(done.authLink!)) ? toast.success("Link copied") : toast.error("Could not copy the link."))}>
                        Copy link
                      </Button>
                      <Button size="sm" icon={<Mail className="size-4" aria-hidden />} onClick={() => send("email")}>
                        Email
                      </Button>
                      <Button size="sm" icon={<MessageCircle className="size-4" aria-hidden />} onClick={() => send("whatsapp")}>
                        WhatsApp
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p>NSE emails and texts the client a link to approve the account. Orders go through only after it.</p>
                )}
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  if (!form) {
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Register on NSE</DialogTitle>
          </DialogHeader>
          <div className="mt-3 h-40 animate-pulse rounded-md bg-secondary/60" aria-label="Loading" />
        </DialogContent>
      </Dialog>
    );
  }

  const f = form;
  const set = (patch: Partial<UccForm>) => setForm({ ...f, ...patch });
  const kind = taxStatusKind(f.taxStatus);
  const nri = kind === "nri";
  const canNominate = kind === "person" || kind === "nri";
  const joint = f.holding !== "SI";
  const errors = validateUcc(f, todayIso());
  const steps: Array<[UccStep, string]> = [["client", kind === "entity" || kind === "huf" ? "Investor" : "Client"], ["bank", "Bank & address"], ...(canNominate ? ([["nominee", "Nominee"]] as Array<[UccStep, string]>) : []), ["fatca", "FATCA & send"]];
  // Changing the tax status can take the nominee step away.
  const at = Math.max(0, steps.findIndex(([k]) => k === step));
  const here = steps[at][0];
  const onLast = at === steps.length - 1;
  const errorsOf = (k: UccStep) => errors.filter((e) => uccStepOf(e) === k || (k === "client" && !steps.some(([s]) => s === uccStepOf(e))));
  const shown = tried.includes(here) ? (onLast ? errors : errorsOf(here)) : [];
  const goTo = (k: UccStep) => {
    setTried((t) => (t.includes(here) ? t : [...t, here]));
    setStep(k);
  };
  function next() {
    setTried((t) => (t.includes(here) ? t : [...t, here]));
    if (!errorsOf(here).length) setStep(steps[at + 1][0]);
    else body.current?.scrollTo({ top: 0 });
  }
  const setNominee = (i: number, n: UccNominee) => set({ nominees: f.nominees.map((x, j) => (j === i ? n : x)) });

  async function submit() {
    setTried(steps.map(([k]) => k));
    if (errors.length) return body.current?.scrollTo({ top: 0 });
    setSaving(true);
    setError(null);
    try {
      const { ok, j } = await post(`/api/investors/${investorId}/nse/ucc/register`, { form: f });
      if (!ok) {
        body.current?.scrollTo({ top: 0 });
        return setError(j.error ?? "Could not register");
      }
      setDone(j.reg);
      if (j.reg.status === "registered") await onSaved();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="flex max-w-3xl flex-col overflow-hidden" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Register on NSE</DialogTitle>
        </DialogHeader>
        <nav className="nse-wizard mt-4 shrink-0" aria-label="Steps">
          {steps.map(([k, label], i) => {
            const left = tried.includes(k) ? errorsOf(k).length : 0;
            return (
              <button key={k} type="button" aria-current={here === k ? "step" : undefined} data-done={(tried.includes(k) && !left) || undefined} onClick={() => goTo(k)}>
                <span className="nse-num">{tried.includes(k) && !left ? <Check className="size-3.5" aria-label="Complete" /> : i + 1}</span>
                {label}
                {left > 0 && <span className="block text-xs text-destructive">{left} to fix</span>}
              </button>
            );
          })}
        </nav>
        {last && last.status !== "registered" && (
          <p className="mt-2 rounded-md bg-warning/10 px-3 py-2 text-sm">
            Last attempt ({last.clientCode}): {last.status === "unknown" ? "NSE's answer did not arrive — check the code on NSE first." : last.remark ?? "not registered"}
          </p>
        )}
        <div ref={body} className="mt-4 min-h-0 flex-1 space-y-5 overflow-y-auto pr-1 text-sm">
          {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2" role="alert">{error}</p>}
          {shown.length > 0 && (
            <ul className="space-y-1 rounded-md border border-warning/50 bg-warning/5 px-3 py-2" role="alert">
              {shown.map((e) => (
                <li key={e}>
                  {onLast && uccStepOf(e) !== here ? (
                    <button type="button" className="link text-left" onClick={() => setStep(steps.some(([s]) => s === uccStepOf(e)) ? uccStepOf(e) : "client")}>
                      {e}
                    </button>
                  ) : (
                    e
                  )}
                </li>
              ))}
            </ul>
          )}
          {here === "client" && (
          <>
          <Section title="Account">
            <Field label="Client code" required hint="Up to 10 letters or digits; the PAN by default">
              {(id, d) => <input id={id} aria-describedby={d} className="input-base w-full font-mono" value={f.clientCode} onChange={(e) => set({ clientCode: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) })} />}
            </Field>
            <Field label="Tax status" required>
              {(id) => <Select id={id} value={f.taxStatus} onChange={(v) => set({ taxStatus: v })} options={UCC_TAX_STATUSES} />}
            </Field>
            <Field label="Holding">
              {(id) => (
                <select
                  id={id}
                  className="input-base w-full"
                  value={f.holding}
                  disabled={!canNominate}
                  onChange={(e) => {
                    const h = e.target.value as UccForm["holding"];
                    set({ holding: h, second: h === "SI" ? null : f.second ?? emptyPerson() });
                  }}
                >
                  <option value="SI">Single</option>
                  <option value="JO">Joint</option>
                  <option value="AS">Anyone or survivor</option>
                </select>
              )}
            </Field>
            <Field label="Gender" required={kind !== "entity" && kind !== "huf"}>
              {(id) => <Select id={id} value={f.gender} onChange={(v) => set({ gender: v as UccForm["gender"] })} options={[["M", "Male"], ["F", "Female"], ["O", "Other"]]} blank="—" />}
            </Field>
            <Field label="Occupation" required>
              {(id) => <Select id={id} value={f.occupation} onChange={(v) => set({ occupation: v })} options={UCC_OCCUPATIONS} blank="Pick…" />}
            </Field>
            <Field label="Units held">
              {(id) => (
                <select id={id} className="input-base w-full" value={f.clientType} onChange={(e) => set({ clientType: e.target.value as "P" | "D" })}>
                  <option value="P">Statement of account (physical)</option>
                  <option value="D">Demat</option>
                </select>
              )}
            </Field>
            {f.clientType === "D" && (
              <>
                <Field label="Depository" required>
                  {(id) => <Select id={id} value={f.defaultDp} onChange={(v) => set({ defaultDp: v as UccForm["defaultDp"] })} options={[["CDSL", "CDSL"], ["NSDL", "NSDL"]]} blank="Pick…" />}
                </Field>
                <Field label="DP ID" required>
                  {(id) => <Text id={id} value={f.dpId} onChange={(v) => set({ dpId: v })} upper mono />}
                </Field>
                <Field label="DP client ID" required>
                  {(id) => <Text id={id} value={f.dpClientId} onChange={(v) => set({ dpClientId: v.replace(/\D/g, "") })} mono inputMode="numeric" />}
                </Field>
              </>
            )}
          </Section>

          <Section title={kind === "minor" ? "The minor" : kind === "entity" || kind === "huf" ? "The investor" : "First holder"}>
            <PersonFields who={kind === "minor" ? "Minor's" : kind === "entity" ? "Name," : "First holder's"} p={f.primary} set={(p) => set({ primary: p })} contact={kind !== "minor"} />
          </Section>

          {kind === "minor" && f.guardian && (
            <Section title="Guardian">
              <PersonFields who="Guardian's" p={f.guardian} set={(p) => set({ guardian: { ...f.guardian!, ...p } })} contact />
              <Field label="Relation to the minor" required>
                {(id) => <Select id={id} value={f.guardian!.relation} onChange={(v) => set({ guardian: { ...f.guardian!, relation: v } })} options={UCC_GUARDIAN_RELATIONS} />}
              </Field>
            </Section>
          )}

          {joint && f.second && (
            <Section title="Second holder">
              <PersonFields who="Second holder's" p={f.second} set={(p) => set({ second: p })} contact />
            </Section>
          )}

          </>
          )}

          {here === "bank" && (
          <>
          <Section title="Bank for pay-outs">
            <Field label="Account number" required hint="Typed once; the CRM keeps only the last 4 digits">
              {(id, d) => <input id={id} aria-describedby={d} className="input-base w-full font-mono" value={f.bank.accountNo} autoComplete="off" onChange={(e) => set({ bank: { ...f.bank, accountNo: e.target.value.replace(/\s+/g, "") } })} />}
            </Field>
            <Field label="IFSC" required>
              {(id) => <Text id={id} value={f.bank.ifsc} onChange={(v) => set({ bank: { ...f.bank, ifsc: v.trim() } })} upper mono />}
            </Field>
            <Field label="Account type">
              {(id) => <Select id={id} value={f.bank.accountType} onChange={(v) => set({ bank: { ...f.bank, accountType: v } })} options={UCC_ACCOUNT_TYPES} />}
            </Field>
            <Field label="MICR" optional>
              {(id) => <Text id={id} value={f.bank.micr} onChange={(v) => set({ bank: { ...f.bank, micr: v.replace(/\D/g, "").slice(0, 9) } })} mono inputMode="numeric" />}
            </Field>
          </Section>

          {!nri ? (
            <Section title="Address">
              <Field label="Line 1" required className="sm:col-span-2">
                {(id) => <Text id={id} value={f.address.line1} onChange={(v) => set({ address: { ...f.address, line1: v.slice(0, 120) } })} upper />}
              </Field>
              <Field label="Line 2" optional>
                {(id) => <Text id={id} value={f.address.line2} onChange={(v) => set({ address: { ...f.address, line2: v.slice(0, 120) } })} upper />}
              </Field>
              <Field label="Line 3" optional>
                {(id) => <Text id={id} value={f.address.line3} onChange={(v) => set({ address: { ...f.address, line3: v.slice(0, 120) } })} upper />}
              </Field>
              <Field label="City" required>
                {(id) => <Text id={id} value={f.address.city} onChange={(v) => set({ address: { ...f.address, city: v } })} upper />}
              </Field>
              <Field label="State" required>
                {(id) => <Select id={id} value={f.address.state} onChange={(v) => set({ address: { ...f.address, state: v } })} options={UCC_STATES} blank="Pick…" />}
              </Field>
              <Field label="Pincode" required>
                {(id) => <Text id={id} value={f.address.pincode} onChange={(v) => set({ address: { ...f.address, pincode: v.replace(/\D/g, "").slice(0, 6) } })} mono inputMode="numeric" />}
              </Field>
            </Section>
          ) : (
            f.foreign && (
              <Section title="Overseas address">
                <Field label="Line 1" required className="sm:col-span-2">
                  {(id) => <Text id={id} value={f.foreign!.line1} onChange={(v) => set({ foreign: { ...f.foreign!, line1: v.slice(0, 40) } })} upper />}
                </Field>
                <Field label="Line 2" optional>
                  {(id) => <Text id={id} value={f.foreign!.line2} onChange={(v) => set({ foreign: { ...f.foreign!, line2: v.slice(0, 40) } })} upper />}
                </Field>
                <Field label="City" required>
                  {(id) => <Text id={id} value={f.foreign!.city} onChange={(v) => set({ foreign: { ...f.foreign!, city: v } })} upper />}
                </Field>
                <Field label="State / province" required>
                  {(id) => <Text id={id} value={f.foreign!.state} onChange={(v) => set({ foreign: { ...f.foreign!, state: v } })} upper />}
                </Field>
                <Field label="Postal code" required>
                  {(id) => <Text id={id} value={f.foreign!.pincode} onChange={(v) => set({ foreign: { ...f.foreign!, pincode: v.slice(0, 10) } })} upper mono />}
                </Field>
                <Field label="Country" required>
                  {(id) => <Select id={id} value={f.foreign!.country} onChange={(v) => set({ foreign: { ...f.foreign!, country: v } })} options={COUNTRIES} blank="Pick…" />}
                </Field>
              </Section>
            )
          )}

          </>
          )}

          {here === "nominee" && canNominate && (
            <Section
              title="Nomination"
              aside={
                f.nominationOpt && f.nominees.length < 3 ? (
                  <Button size="sm" variant="ghost" icon={<Plus className="size-4" aria-hidden />} onClick={() => set({ nominees: [...f.nominees, { ...newNominee(), sharePct: 0 }] })}>
                    Nominee
                  </Button>
                ) : null
              }
            >
              <Field label="Nomination" required className="sm:col-span-2">
                {(id) => (
                  <select
                    id={id}
                    className="input-base w-full"
                    value={f.nominationAsk ? "" : f.nominationOpt ? "Y" : "N"}
                    onChange={(e) => set({ nominationAsk: !e.target.value, nominationOpt: e.target.value === "Y", nominees: e.target.value === "Y" && !f.nominees.length ? [newNominee()] : f.nominees })}
                  >
                    {f.nominationAsk && <option value="">Pick…</option>}
                    <option value="Y">The client nominates</option>
                    <option value="N">The client opts out of nomination</option>
                  </select>
                )}
              </Field>
              {f.nominationOpt && (
                <Field label="How the client signs it" className="sm:col-span-2" hint={f.nominationAuth === "W" ? "Upload the signed form after registering" : undefined}>
                  {(id, d) => (
                    <select id={id} aria-describedby={d} className="input-base w-full" value={f.nominationAuth} onChange={(e) => set({ nominationAuth: e.target.value as "O" | "W" })}>
                      <option value="O">OTP on NSE&apos;s link</option>
                      <option value="W">Signature on paper</option>
                    </select>
                  )}
                </Field>
              )}
              {f.nominationOpt &&
                f.nominees.map((n, i) => (
                  <div key={i} className="grid grid-cols-1 gap-3 rounded-md bg-secondary/50 p-3 sm:col-span-2 sm:grid-cols-2">
                    <div className="flex items-center justify-between sm:col-span-2">
                      <span className="font-medium">Nominee {i + 1}</span>
                      <button type="button" className="btn-icon" aria-label={`Remove nominee ${i + 1}`} onClick={() => set({ nominees: f.nominees.filter((_, j) => j !== i) })}>
                        <Trash2 className="size-4" aria-hidden />
                      </button>
                    </div>
                    <Field label="Name" required>
                      {(id) => <Text id={id} value={n.name} onChange={(v) => setNominee(i, { ...n, name: v })} upper />}
                    </Field>
                    <Field label="Relation" required>
                      {(id) => <Select id={id} value={n.relation} onChange={(v) => setNominee(i, { ...n, relation: v })} options={UCC_RELATIONS} blank="Pick…" />}
                    </Field>
                    <Field label="Share (%)" required>
                      {(id) => <input id={id} inputMode="decimal" className="input-base w-full" value={String(n.sharePct)} onChange={(e) => setNominee(i, { ...n, sharePct: Number(e.target.value.replace(/[^\d.]/g, "")) || 0 })} />}
                    </Field>
                    <Field label="Date of birth" optional={!n.minor} required={n.minor}>
                      {(id) => <DateField id={id} className="input-base w-full" value={n.dob} max={todayIso()} onChange={(e) => setNominee(i, { ...n, dob: e.target.value })} />}
                    </Field>
                    <Field label="Identity document" required>
                      {(id) => <Select id={id} value={n.idType} onChange={(v) => setNominee(i, { ...n, idType: v })} options={UCC_ID_TYPES} />}
                    </Field>
                    <Field label={n.idType === "2" ? "Aadhaar — last 4 digits" : "Number"} required>
                      {(id) => <Text id={id} value={n.idNumber} onChange={(v) => setNominee(i, { ...n, idNumber: v })} upper mono />}
                    </Field>
                    <Field label="Mobile" hint="Mobile or email is needed">
                      {(id) => <Text id={id} value={n.mobile} onChange={(v) => setNominee(i, { ...n, mobile: v.replace(/\D/g, "").slice(-10) })} mono inputMode="tel" />}
                    </Field>
                    <Field label="Email">
                      {(id) => <Text id={id} value={n.email} onChange={(v) => setNominee(i, { ...n, email: v })} inputMode="email" />}
                    </Field>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={n.minor} onChange={(e) => setNominee(i, { ...n, minor: e.target.checked })} />
                      Nominee is a minor
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={n.sameAddress} onChange={(e) => setNominee(i, { ...n, sameAddress: e.target.checked })} />
                      Same address as the client
                    </label>
                    {n.minor && (
                      <>
                        <Field label="Nominee's guardian" required>
                          {(id) => <Text id={id} value={n.guardianName} onChange={(v) => setNominee(i, { ...n, guardianName: v })} upper />}
                        </Field>
                        <Field label="Guardian's PAN" optional>
                          {(id) => <Text id={id} value={n.guardianPan} onChange={(v) => setNominee(i, { ...n, guardianPan: v })} upper mono />}
                        </Field>
                      </>
                    )}
                    {!n.sameAddress && (
                      <>
                        <Field label="Address" required className="sm:col-span-2">
                          {(id) => <Text id={id} value={n.address1} onChange={(v) => setNominee(i, { ...n, address1: v.slice(0, 40) })} upper />}
                        </Field>
                        <Field label="City" required>
                          {(id) => <Text id={id} value={n.city} onChange={(v) => setNominee(i, { ...n, city: v })} upper />}
                        </Field>
                        <Field label="Pincode" required>
                          {(id) => <Text id={id} value={n.pincode} onChange={(v) => setNominee(i, { ...n, pincode: v.slice(0, 10) })} mono />}
                        </Field>
                      </>
                    )}
                  </div>
                ))}
            </Section>
          )}

          {here === "fatca" && (kind !== "entity" ? (
            <Section title="FATCA declaration">
              <label className="flex items-center gap-2 sm:col-span-2">
                <input type="checkbox" checked={f.fatca.file} onChange={(e) => set({ fatca: { ...f.fatca, file: e.target.checked } })} />
                File FATCA with the registration
              </label>
              {f.fatca.file && (
                <>
                  <Field label="Place of birth" required>
                    {(id) => <Text id={id} value={f.fatca.placeOfBirth} onChange={(v) => set({ fatca: { ...f.fatca, placeOfBirth: v } })} upper />}
                  </Field>
                  <Field label="Country of birth" required>
                    {(id) => <Select id={id} value={f.fatca.countryOfBirth} onChange={(v) => set({ fatca: { ...f.fatca, countryOfBirth: v } })} options={COUNTRIES} blank="Pick…" />}
                  </Field>
                  <Field label="Tax resident of" required>
                    {(id) => <Select id={id} value={f.fatca.taxResidency} onChange={(v) => set({ fatca: { ...f.fatca, taxResidency: v, tin: v === "IN" ? f.primary.pan : f.fatca.tin } })} options={COUNTRIES} blank="Pick…" />}
                  </Field>
                  <Field label={f.fatca.taxResidency === "IN" ? "Tax number (PAN)" : "Tax identification number"} required>
                    {(id) => <Text id={id} value={f.fatca.tin} onChange={(v) => set({ fatca: { ...f.fatca, tin: v } })} upper mono />}
                  </Field>
                  <Field label="Source of wealth" required>
                    {(id) => <Select id={id} value={f.fatca.sourceOfWealth} onChange={(v) => set({ fatca: { ...f.fatca, sourceOfWealth: v } })} options={FATCA_WEALTH_SOURCES} blank="Pick…" />}
                  </Field>
                  <Field label="Annual income" required>
                    {(id) => <Select id={id} value={f.fatca.incomeSlab} onChange={(v) => set({ fatca: { ...f.fatca, incomeSlab: v } })} options={FATCA_INCOME_SLABS} blank="Pick…" />}
                  </Field>
                  <Field label="Politically exposed">
                    {(id) => <Select id={id} value={f.fatca.pep} onChange={(v) => set({ fatca: { ...f.fatca, pep: v as "N" | "Y" | "R" } })} options={[["N", "No"], ["Y", "Yes"], ["R", "Related to one"]]} />}
                  </Field>
                </>
              )}
            </Section>
          ) : (
            <p className="rounded-md bg-secondary/60 px-3 py-2 text-muted-foreground">An entity&apos;s FATCA needs its owners and classification — file it on NSE after registering.</p>
          ))}

          {here === "fatca" && (
            <Section title="What goes to NSE">
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-md bg-secondary/60 p-3 sm:col-span-2 sm:grid-cols-2">
                {(
                  [
                    ["Client code", f.clientCode],
                    ["Name", [f.primary.firstName, f.primary.middleName, f.primary.lastName].filter(Boolean).join(" ")],
                    ["PAN", f.primary.pan],
                    ["Link goes to", [f.guardian?.mobile || f.primary.mobile, f.guardian?.email || f.primary.email].filter(Boolean).join(" · ")],
                    ["Bank", [f.bank.ifsc, f.bank.accountNo ? `••${f.bank.accountNo.slice(-4)}` : ""].filter(Boolean).join(" · ")],
                    ...(canNominate ? [["Nomination", f.nominationAsk ? "—" : f.nominationOpt ? f.nominees.map((n) => `${n.name} ${n.sharePct}%`).join(", ") : "Opted out"]] : []),
                  ] as Array<[string, string]>
                ).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-xs text-muted-foreground">{k}</dt>
                    <dd className="break-words">{v || "—"}</dd>
                  </div>
                ))}
              </dl>
            </Section>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" className="sm:mr-auto" onClick={onClose}>
            Cancel
          </Button>
          {at > 0 && (
            <Button disabled={saving} onClick={() => goTo(steps[at - 1][0])}>
              Back
            </Button>
          )}
          {onLast ? (
            <Button variant="primary" loading={saving} onClick={submit}>
              Register on NSE
            </Button>
          ) : (
            <Button variant="primary" onClick={next}>
              Next
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
