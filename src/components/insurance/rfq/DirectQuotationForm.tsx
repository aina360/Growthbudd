"use client";

/**
 * Direct quotation (flag "insuranceRfq"): the client and each insurer's premium
 * typed in, with no RFQ. New, or one being edited before the client has it.
 */

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Plus, Star, Trash2 } from "lucide-react";
import { InvestorLookup } from "@/components/common/InvestorLookup";
import { InsurerField } from "@/components/product-companies/InsurerField";
import { Button } from "@/components/ui/Button";
import { DateField } from "@/components/ui/DateField";
import { Field } from "@/components/ui/Field";
import { FileDrop } from "@/components/ui/FileDrop";
import { FormActions } from "@/components/ui/FormActions";
import { SelectField } from "@/components/ui/SelectField";
import { notify } from "@/components/ui/Toast";
import { formatDate, formatMoneyFull } from "@/lib/format";
import { NATURES, typesFor, type RfqView } from "@/lib/insurance/rfq/core";
import type { PolicyChoice } from "@/lib/insurance/rfq/create";
import type { SavedQuotation } from "@/lib/insurance/rfq/direct";
import { categoryOfLead, MAX_OPTIONS, repeated, suggested, VALID_DAYS, type DirectInput } from "@/lib/insurance/rfq/direct-core";
import { categoryOf, FILE_ACCEPT, isLifeType, quoteTermsFor, RFQ_CATEGORIES, type Answers } from "@/lib/insurance/rfq/form";
import { addDays, istToday } from "@/lib/insurance/rfq/renewal-core";
import { cn } from "@/lib/utils";
import { PhoneField } from "@/components/ui/PhoneField";

type Person = { id: string; name: string };
/** `phone` / `email`: what is on file, which this form does not change. */
type Who = { kind: "investor" | "lead"; id: string; name: string; phone: string | null; email: string | null };
type Option = { key: number; insurer: string; plan: string; premium: string; sum: string; terms: Answers; covers: string; notes: string; recommended: boolean; file: File | null; document?: string };

const num = (v: string) => { const n = Number(v.replace(/[^0-9.]/g, "")); return v.trim() && Number.isFinite(n) ? n : null; };
const amount = (v: string) => v.replace(/[^0-9.]/g, "");
const str = (n: number | null | undefined) => (n == null ? "" : String(n));
const MAX_FILE = 15 * 1024 * 1024;
let keys = 0;
const blank = (): Option => ({ key: ++keys, insurer: "", plan: "", premium: "", sum: "", terms: {}, covers: "", notes: "", recommended: false, file: null });

export function DirectQuotationForm({ me, saved, client }: {
  me?: Person;
  /** Started from a client's page. */
  client?: Who;
  saved?: { opportunityId: string; rfq: RfqView; client: Person; journey: string | null };
}) {
  const router = useRouter();
  const rfq = saved?.rfq;
  const allowed = saved ? new Set(typesFor(saved.journey).map(([k]) => k)) : null;
  const categories = RFQ_CATEGORIES.filter((c) => !allowed || allowed.has(c.type));
  const [who, setWho] = useState<Who | null>(client ?? null);
  /** Someone the CRM does not know yet; null while searching. */
  const [newName, setNewName] = useState<string | null>(null);
  const [mobile, setMobile] = useState(client?.phone ?? "");
  const [email, setEmail] = useState(client?.email ?? "");
  const [category, setCategory] = useState(rfq ? categoryOf(rfq.policyType, rfq.details.line) : "");
  const [nature, setNature] = useState<DirectInput["nature"]>(rfq && rfq.nature !== "endorsement" ? rfq.nature : "new");
  const [plan, setPlan] = useState(rfq?.plan ?? "");
  const [cover, setCover] = useState(rfq?.policyType === "motor" ? rfq.details.idv ?? "" : str(rfq?.sumInsured));
  const [validTill, setValidTill] = useState(rfq ? rfq.validTill ?? "" : addDays(istToday(), VALID_DAYS));
  const [ownerId, setOwnerId] = useState(me?.id ?? "");
  const [note, setNote] = useState(rfq?.clientNote ?? "");
  const [renewalOf, setRenewalOf] = useState(rfq?.renews?.id ?? "");
  const [policies, setPolicies] = useState<PolicyChoice[]>([]);
  const [assignees, setAssignees] = useState<Person[]>([]);
  const [options, setOptions] = useState<Option[]>(() => rfq
    ? rfq.quotes.map((q) => ({ key: ++keys, insurer: q.insurer, plan: q.plan ?? "", premium: str(q.premium), sum: str(q.sumInsured), terms: q.terms ?? {}, covers: q.covers.join(", "), notes: q.notes ?? "", recommended: q.recommended, file: null, document: q.document?.name }))
    : [blank(), blank()]);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);

  const picked = RFQ_CATEGORIES.find((c) => c.value === category);
  const type = picked?.type ?? "", motor = type === "motor", life = isLifeType(type);
  const terms = new Set(type ? quoteTermsFor(type).map((t) => t.key) : []);
  const coverLabel = motor ? "IDV (₹)" : life ? "Sum assured (₹)" : "Sum insured (₹)";
  const clientId = saved?.client.id ?? (who?.kind === "investor" ? who.id : null);
  const renewable = policies.filter((p) => p.policyType === type && p.dueOn);
  const phoneOnFile = !!who?.phone, emailOnFile = !!who?.email;

  useEffect(() => {
    if (!clientId) { setPolicies([]); setAssignees([]); return; }
    let live = true;
    fetch(`/api/insurance/rfq/policies?investorId=${clientId}`).then(async (r) => {
      if (!r.ok || !live) return;
      const j = await r.json();
      if (live) { setPolicies(j.policies); setAssignees(j.assignees); }
    }).catch(() => {});
    return () => { live = false; };
  }, [clientId]);

  async function pick(next: Who) {
    setWho(next);
    setMobile(next.phone ?? "");
    setEmail(next.email ?? "");
    setOwnerId(me?.id ?? "");
    setRenewalOf("");
    if (next.kind !== "lead") return;
    // What the lead asked for.
    const lead = await fetch(`/api/leads/${next.id}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!lead) return;
    if (!lead.insuranceProduct) { clearWho(); return notify.error("This is an investment lead. Convert it to a client first."); }
    const c = categoryOfLead(lead.insuranceProduct);
    if (c) setCategory((now) => now || c);
    if (lead.policyNature === "Renewal") setNature("renewal"); else if (lead.policyNature === "Rollover") setNature("port");
  }
  function clearWho() { setWho(null); setMobile(""); setEmail(""); setRenewalOf(""); setOwnerId(me?.id ?? ""); }

  const set = (key: number, v: Partial<Option>) => setOptions((list) => list.map((o) => (o.key === key ? { ...o, ...v } : o)));
  const star = (key: number) => setOptions((list) => list.map((o) => ({ ...o, recommended: o.key === key ? !o.recommended : false })));
  const filled = options.filter((o) => o.insurer.trim() || o.premium || o.plan.trim());
  const priced = options.filter((o) => o.insurer.trim() && (num(o.premium) ?? 0) > 0);
  const lead = priced.length ? suggested(priced.map((o) => ({ key: o.key, premium: num(o.premium)!, recommended: o.recommended }))).key : null;

  function problem(): string | null {
    if (!saved && !who && !(newName ?? "").trim()) return "Pick the client, or add a new person.";
    if (!saved && !who?.phone && mobile.replace(/[^0-9]/g, "").length < 10 && who?.kind !== "investor") return "Enter a 10-digit mobile number.";
    if (!picked) return "Choose the category.";
    if (!priced.length) return "Enter at least one insurer with a premium.";
    const half = filled.find((o) => !priced.includes(o));
    if (half) return half.insurer.trim() ? `Enter ${half.insurer.trim()}'s premium, or remove the row.` : "One row has no insurer. Choose it, or remove the row.";
    const twice = repeated(priced);
    if (twice) return `${twice} is there twice. Keep one quote for each insurer.`;
    if (validTill && validTill < istToday()) return "Pick a valid-until date from today on.";
    return null;
  }

  async function save() {
    setTried(true);
    const stop = problem();
    if (stop) return notify.error(stop);
    setBusy(true);
    try {
      const contact = { mobile: phoneOnFile ? null : mobile.trim(), email: emailOnFile ? null : email.trim() };
      const res = await fetch(saved ? `/api/insurance/quotations/${saved.opportunityId}` : "/api/insurance/quotations", {
        method: saved ? "PUT" : "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          policyType: type, line: picked?.line ?? null, nature, plan: plan.trim() || null, sumInsured: motor ? null : num(cover), idv: motor ? num(cover) : null,
          validTill: validTill || null, clientNote: note.trim() || null, renewalOf: nature === "renewal" && renewalOf ? renewalOf : null,
          options: priced.map((o) => ({
            insurer: o.insurer.trim(), plan: o.plan.trim() || null, premium: num(o.premium), sumInsured: motor ? null : num(o.sum),
            terms: Object.fromEntries(Object.entries(o.terms).filter(([, v]) => v)), covers: o.covers.split(",").map((c) => c.trim()).filter(Boolean), notes: o.notes.trim() || null, recommended: o.recommended,
          })),
          ...(saved ? {} : {
            client: who ? { ...(who.kind === "lead" ? { leadId: who.id } : { id: who.id }), ...contact } : { name: newName!.trim(), mobile: mobile.trim(), email: email.trim() },
            ownerId: ownerId || null,
          }),
        }),
      });
      const j = await res.json().catch(() => ({})) as SavedQuotation & { error?: string };
      if (!res.ok) return notify.error(j.error ?? "Could not save");
      const failed: string[] = [];
      for (const o of priced) {
        if (!o.file) continue;
        const quoteId = j.quotes.find((q) => q.insurer.toLowerCase() === o.insurer.trim().toLowerCase())?.id;
        const form = new FormData();
        form.set("quoteId", quoteId ?? "");
        form.set("file", o.file);
        const up = await fetch(`/api/opportunities/${j.opportunityId}/rfq/files`, { method: "POST", body: form }).catch(() => null);
        if (!up?.ok) failed.push(o.file.name);
      }
      if (failed.length) notify.error(`Saved, but these files did not upload: ${failed.join(", ")}`); else notify.success(saved ? "Saved" : "Quotation created");
      router.push(`/dashboard/opportunities/${j.opportunityId}`);
      router.refresh();
    } catch {
      notify.error("Could not reach the server");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <section className="card-surface p-5">
        <h2 className="section-title mb-4">Client &amp; cover</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {!saved && (<>
            <Field label="Client name" required error={tried && !who && !(newName ?? "").trim() ? "Pick or type the client" : null}>
              {(id, d, bad) => (newName !== null ? (
                <div className="flex gap-2">
                  <input id={id} aria-describedby={d} aria-invalid={bad} className="input-base" value={newName} onChange={(e) => setNewName(e.target.value)} />
                  <Button size="sm" variant="ghost" onClick={() => { setNewName(null); setMobile(""); setEmail(""); }}>Search</Button>
                </div>
              ) : (
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <InvestorLookup
                      includeLeads value={who?.id ?? null} displayName={who?.name ?? null} displayKind={who?.kind} placeholder="Search clients and leads"
                      onSelect={(rid, name, kind, r) => void pick({ kind: kind ?? "investor", id: rid, name, phone: r?.phone ?? null, email: r?.email ?? null })}
                      onClear={clearWho}
                      onCreate={(q) => { const isNumber = /^[+0-9 -]{6,}$/.test(q); setNewName(isNumber ? "" : q); setMobile(isNumber ? q : ""); setEmail(""); }}
                    />
                  </div>
                  {!who && <Button variant="ghost" icon={<Plus className="size-4" />} onClick={() => { setNewName(""); setMobile(""); setEmail(""); }}>New</Button>}
                </div>
              ))}
            </Field>
            <Field label="Mobile" required={!who}>{(id, d) => <PhoneField id={id} aria-describedby={d} disabled={phoneOnFile} value={mobile} onChange={setMobile} />}</Field>
            <Field label="Email">{(id, d) => <input id={id} aria-describedby={d} type="email" className="input-base" disabled={emailOnFile} value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
          </>)}
          <Field label="Category" required error={tried && !picked ? "Choose the category" : null}>
            {(id, d) => <SelectField id={id} aria-describedby={d} value={category} onChange={(e) => { setCategory(e.target.value); setRenewalOf(""); }} className="w-full"><option value="">Choose</option>{categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</SelectField>}
          </Field>
          <Field label="Product / plan">{(id, d) => <input id={id} aria-describedby={d} className="input-base" value={plan} onChange={(e) => setPlan(e.target.value)} />}</Field>
          <Field label="New / renewal">
            {(id, d) => <SelectField id={id} aria-describedby={d} value={nature} onChange={(e) => setNature(e.target.value as DirectInput["nature"])} className="w-full">{NATURES.filter(([k]) => k !== "endorsement").map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>}
          </Field>
          {nature === "renewal" && renewable.length > 0 && (
            <Field label="Policy to renew">
              {(id, d) => <SelectField id={id} aria-describedby={d} value={renewalOf} onChange={(e) => setRenewalOf(e.target.value)} className="w-full"><option value="">Not on file</option>{renewable.map((p) => <option key={p.id} value={p.id}>{[p.policyNumber ?? "No number", p.insurer, p.regNo, `due ${formatDate(p.dueOn)}`].filter(Boolean).join(" · ")}</option>)}</SelectField>}
            </Field>
          )}
          <Field label={coverLabel}>{(id, d) => <input id={id} aria-describedby={d} className="input-base" inputMode="decimal" value={cover} onChange={(e) => setCover(amount(e.target.value))} />}</Field>
          <Field label="Valid until">{(id, d) => <DateField id={id} aria-describedby={d} value={validTill} onChange={(e) => setValidTill(e.target.value)} />}</Field>
          {!saved && me && (
            <Field label="Owner">
              {(id, d) => (
                <SelectField id={id} aria-describedby={d} value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className="w-full">
                  {!assignees.some((a) => a.id === me.id) && <option value={me.id}>{me.name}</option>}
                  {assignees.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </SelectField>
              )}
            </Field>
          )}
          <Field label="Note for the client" hint="Shown with the comparison." className="sm:col-span-2 lg:col-span-3">{(id, d) => <textarea id={id} aria-describedby={d} className="input-base" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        </div>
      </section>

      <section className="card-surface p-5">
        <h2 className="section-title mb-4">Insurers</h2>
        <div className="space-y-3">
          {options.map((o, i) => {
            const text = (label: string, value: string, change: (v: string) => void, money?: boolean, required?: boolean) => (
              <Field label={label} required={required}>{(id, d) => <input id={id} aria-describedby={d} className="input-base" inputMode={money ? "decimal" : undefined} value={value} onChange={(e) => change(money ? amount(e.target.value) : e.target.value)} />}</Field>
            );
            const term = (key: string, label: string) => terms.has(key) && text(label, o.terms[key] ?? "", (v) => set(o.key, { terms: { ...o.terms, [key]: v } }), true);
            return (
              <div key={o.key} className={cn("rounded-lg border p-4", o.key === lead ? "border-primary/40 bg-primary/5" : "border-border")}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">Insurer {i + 1}{num(o.premium) ? <span className="ml-2 font-normal tabular-nums text-muted-foreground">{formatMoneyFull(num(o.premium))}</span> : null}</h3>
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" variant="ghost" aria-pressed={o.key === lead} icon={<Star className={cn("size-3.5", o.key === lead && "fill-current text-primary")} />} onClick={() => star(o.key)}>{o.key === lead ? "Our suggestion" : "Suggest"}</Button>
                    <button type="button" className="btn-icon" aria-label={`Remove insurer ${i + 1}`} title="Remove" onClick={() => setOptions((list) => (list.length > 1 ? list.filter((x) => x.key !== o.key) : [blank()]))}><Trash2 className="size-4" /></button>
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="Insurer" required className="lg:col-span-2">{(id) => <InsurerField id={id} value={o.insurer} sections={!type ? ["general", "life"] : life ? ["life"] : ["general"]} onChange={(v) => set(o.key, { insurer: v })} />}</Field>
                  {text("Plan name", o.plan, (v) => set(o.key, { plan: v }))}
                  {text("Total premium (₹)", o.premium, (v) => set(o.key, { premium: v }), true, true)}
                  {term("od", "Own damage (₹)")}
                  {term("tp", "Third party (₹)")}
                  {term("addon", "Add-on premium (₹)")}
                  {motor ? term("idv", coverLabel) : text(coverLabel, o.sum, (v) => set(o.key, { sum: v }), true)}
                  <div className="sm:col-span-2">
                    <Field label="Covers included">{(id, d) => <input id={id} aria-describedby={d} className="input-base" placeholder="With a comma between" value={o.covers} onChange={(e) => set(o.key, { covers: e.target.value })} />}</Field>
                  </div>
                  <div className="sm:col-span-2">{text("Remark", o.notes, (v) => set(o.key, { notes: v }))}</div>
                </div>
                <FileDrop className="mt-3 rounded-lg border border-dashed border-border px-3 py-2">
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-sm">
                    <span className="flex min-w-0 items-center gap-2 text-muted-foreground"><FileText className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{o.file?.name ?? o.document ?? "Quote PDF"}</span></span>
                    <span className="shrink-0 text-xs font-medium text-primary">{o.file || o.document ? "Replace" : "Add"}</span>
                    <input type="file" accept={FILE_ACCEPT} className="sr-only" aria-label={`Quote PDF, insurer ${i + 1}`} onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f && f.size > MAX_FILE) notify.error("The file must be under 15 MB."); else if (f) set(o.key, { file: f });
                    }} />
                  </label>
                </FileDrop>
              </div>
            );
          })}
          {options.length < MAX_OPTIONS && <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setOptions((list) => [...list, blank()])}>Add insurer</Button>}
        </div>
      </section>

      <div className="card-surface">
        <FormActions>
          <Button onClick={() => router.back()} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy}>{saved ? "Save" : "Create quotation"}</Button>
        </FormActions>
      </div>
    </form>
  );
}
