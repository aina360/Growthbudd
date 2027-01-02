"use client";

/**
 * The RFQ form (flag "insuranceRfq"): a new request, or one being edited. What
 * each policy type asks for is lib/insurance/rfq/form.ts.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Plus, Search, Trash2, Upload, X } from "lucide-react";
import { InvestorLookup } from "@/components/common/InvestorLookup";
import { InsurerField } from "@/components/product-companies/InsurerField";
import { Button } from "@/components/ui/Button";
import { notify } from "@/components/ui/Toast";
import { DateField } from "@/components/ui/DateField";
import { Field } from "@/components/ui/Field";
import { FileDrop } from "@/components/ui/FileDrop";
import { FormActions } from "@/components/ui/FormActions";
import { SelectField } from "@/components/ui/SelectField";
import { formatDate, formatMoneyFull } from "@/lib/format";
import { NATURES, typeLabel, typesFor, type RfqNature, type RfqView } from "@/lib/insurance/rfq/core";
import type { PolicyChoice, PolicyStart } from "@/lib/insurance/rfq/create";
import {
  askedSections, categoryOf, coversFor, fieldsFor, FILE_ACCEPT, isLifeType, liveCount, MAX_ROWS, papersFor, PRIORITIES, RFQ_CATEGORIES, scheduleSum,
  type Answers, type Priority, type RfqField, type RfqTable, type Rows, type Schedules,
  withIdv,
} from "@/lib/insurance/rfq/form";
import type { InsurerEmails } from "@/lib/insurance/rfq/service";
import { Chips } from "./Chips";
import { PhoneField } from "@/components/ui/PhoneField";

type Person = { id: string; name: string };
type Insurer = { insurer: string; email: string; fixed: boolean };
type Picked = { slot: string; file: File };

const num = (v: string) => { const n = Number(v.replace(/[^0-9.]/g, "")); return v.trim() && Number.isFinite(n) ? n : null; };
const amount = (v: string) => v.replace(/[^0-9.]/g, "");
/** These are insured for something else: the vehicle's value, the wages, the trip. */
const NO_SUM = new Set(["motor", "workmen_comp", "group_personal_accident", "travel"]);
const natureIn = (n: RfqNature) => ({ renewal: "The policy to renew", port: "The present policy, if it is on file", endorsement: "The policy to change", new: "" })[n];

export function RfqForm({ rfq, opportunityId, client: startClient, journey, startType, emails, me, prefill }: {
  rfq: RfqView | null;
  /** Editing, or asking on an opportunity that is already open. */
  opportunityId?: string; client?: Person; journey?: string | null; startType?: string;
  emails: InsurerEmails; me?: Person;
  /** Opened from a policy. */
  prefill?: { start: PolicyStart; nature: RfqNature };
}) {
  const router = useRouter();
  const allowed = useMemo(() => (journey ? new Set(typesFor(journey).map(([k]) => k)) : null), [journey]);
  const categories = RFQ_CATEGORIES.filter((c) => !allowed || allowed.has(c.type));
  const [type, setType] = useState(rfq?.policyType ?? prefill?.start.policy.policyType ?? startType ?? "motor");
  const [nature, setNature] = useState<RfqNature>(rfq?.nature ?? prefill?.nature ?? "new");
  const [priority, setPriority] = useState<Priority>(rfq?.priority ?? "medium");
  const [dates, setDates] = useState({ replyBy: rfq?.replyBy ?? "", quoteDueOn: rfq?.quoteDueOn ?? "", validTill: rfq?.validTill ?? "" });
  const [client, setClient] = useState<Person | null>(startClient ?? (prefill ? { id: prefill.start.policy.investorId, name: prefill.start.policy.client } : null));
  const [person, setPerson] = useState<{ name: string; mobile: string; email: string } | null>(null);
  const [assignees, setAssignees] = useState<Person[]>([]);
  const [gstin, setGstin] = useState("");
  const filledGst = useRef("");
  const [ownerId, setOwnerId] = useState(me?.id ?? "");
  const [details, setDetails] = useState<Answers>(rfq?.details ?? prefill?.start.details ?? {});
  const [schedules, setSchedules] = useState<Schedules>(rfq?.schedules ?? prefill?.start.schedules ?? {});
  const [sum, setSum] = useState(String(rfq?.sumInsured ?? prefill?.start.sumInsured ?? ""));
  const [covers, setCovers] = useState<string[]>(rfq?.covers ?? []);
  const [policies, setPolicies] = useState<PolicyChoice[]>([]);
  const [from, setFrom] = useState<PolicyChoice | null>(prefill?.start.policy ?? null);
  const [renewalOf, setRenewalOf] = useState<string | null>(prefill?.start.renewable ? prefill.start.policy.id : null);
  const [insurers, setInsurers] = useState<Insurer[]>(() => (rfq?.quotes.length
    ? rfq.quotes.map((q) => ({ insurer: q.insurer, email: q.email ?? "", fixed: q.status !== "awaited" || !!q.askedAt }))
    : [{ insurer: prefill?.start.insurer.insurer ?? "", email: prefill?.start.insurer.email ?? "", fixed: false }]));
  const [listInsurers, setListInsurers] = useState(rfq?.listInsurers ?? false);
  const [notes, setNotes] = useState(rfq?.notes ?? "");
  const [internalNotes, setInternalNotes] = useState(rfq?.internalNotes ?? "");
  const [paymentLink, setPaymentLink] = useState(rfq?.paymentLink ?? "");
  const [papers, setPapers] = useState(rfq?.files ?? []);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);

  const creating = !opportunityId, life = isLifeType(type);
  const sections = askedSections(type, nature, details, schedules);
  const offered = coversFor(type, details.line);
  const category = categoryOf(type, details.line);
  const tableSum = scheduleSum(schedules);
  const emailOf = (insurer: string, t = type) => { const e = emails[insurer.trim().toLowerCase()]; return (t === "motor" ? e?.motor ?? e?.other : e?.other ?? e?.motor) ?? ""; };

  useEffect(() => {
    if (!client) { setPolicies([]); setAssignees([]); setGstin(""); return; }
    let live = true;
    fetch(`/api/insurance/rfq/policies?investorId=${client.id}`).then(async (r) => {
      if (!r.ok || !live) return;
      const j = await r.json();
      setPolicies(j.policies);
      setAssignees(j.assignees);
      setGstin(j.gstin ?? "");
    }).catch(() => {});
    return () => { live = false; };
  }, [client]);

  // The client's own GST number, on the types that ask for one. A number typed by hand stays.
  useEffect(() => {
    if (rfq || !fieldsFor(type).some((x) => x.key === "gst")) return;
    const ours = filledGst.current;
    filledGst.current = gstin;
    setDetails((d) => (d.gst && d.gst !== ours ? d : (d.gst ?? "") === gstin ? d : { ...d, gst: gstin }));
  }, [gstin, type, rfq]);

  function pickCategory(value: string) {
    const c = RFQ_CATEGORIES.find((x) => x.value === value);
    if (!c) return;
    setType(c.type);
    setDetails((d) => { const { line: _line, ...rest } = d; return c.line ? { ...rest, line: c.line } : rest; });
    // Each desk of an insurer has its own address.
    setInsurers((list) => list.map((x) => (x.fixed || (x.email && x.email !== emailOf(x.insurer)) ? x : { ...x, email: emailOf(x.insurer, c.type) })));
  }

  async function startFrom(p: PolicyChoice, asNature: RfqNature = nature) {
    const res = await fetch(`/api/insurance/rfq/policies?policyId=${p.id}&nature=${asNature}`).catch(() => null);
    const j = res ? await res.json().catch(() => null) as (PolicyStart & { error?: string }) | null : null;
    if (!res?.ok || !j) return notify.error(j?.error ?? "Could not read that policy");
    if (allowed && !allowed.has(j.policy.policyType)) return notify.error("That policy belongs on another opportunity.");
    if (j.note) notify.error(j.note);
    setFrom(j.policy);
    setRenewalOf(j.renewable ? j.policy.id : null);
    if (creating && !client) { setPerson(null); setClient({ id: j.policy.investorId, name: j.policy.client }); }
    setType(j.policy.policyType);
    setDetails((d) => ({ ...d, ...j.details }));
    setSchedules((s) => ({ ...s, ...j.schedules }));
    if (j.sumInsured) setSum(String(j.sumInsured));
    setInsurers((list) => (list.some((x) => x.insurer.trim()) ? list : [{ insurer: j.insurer.insurer, email: j.insurer.email ?? "", fixed: false }]));
  }

  async function save() {
    if (!client && !(person?.name.trim() && person.mobile.trim())) {
      setMissing(true);
      return notify.error("Pick the client, or add a new person with a mobile number.");
    }
    setBusy(true);
    try {
      const body = {
        policyType: type, nature, priority, sumInsured: num(sum) ?? (tableSum || null), details, schedules, covers: covers.filter((c) => offered.includes(c) || rfq?.covers.includes(c)),
        notes: notes || null, internalNotes: internalNotes || null, paymentLink: paymentLink.trim() || null, listInsurers, renewalOf,
        replyBy: dates.replyBy || null, quoteDueOn: dates.quoteDueOn || null, validTill: dates.validTill || null,
        insurers: insurers.filter((x) => x.insurer.trim()).map(({ insurer, email }) => ({ insurer, email: email.trim() })),
        ...(creating ? { client: client ? { id: client.id } : person, ownerId: client ? ownerId || null : null } : {}),
      };
      const res = await fetch(creating ? "/api/insurance/rfq" : `/api/opportunities/${opportunityId}/rfq`, {
        method: creating ? "POST" : "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return notify.error(j.error ?? "Could not save");
      const id: string = opportunityId ?? j.opportunityId;
      const failed: string[] = [];
      for (const p of picked) {
        const form = new FormData();
        form.set("slot", p.slot);
        form.set("file", p.file);
        const up = await fetch(`/api/opportunities/${id}/rfq/files`, { method: "POST", body: form }).catch(() => null);
        if (!up?.ok) failed.push(p.file.name);
      }
      if (failed.length) notify.error(`Saved, but these files did not upload: ${failed.join(", ")}`); else notify.success("Saved");
      router.push(`/dashboard/opportunities/${id}`);
      router.refresh();
    } catch {
      notify.error("Could not reach the server");
    } finally {
      setBusy(false);
    }
  }

  async function removePaper(documentId: string) {
    const res = await fetch(`/api/opportunities/${opportunityId}/rfq/files?documentId=${documentId}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) setPapers((list) => list.filter((x) => x.documentId !== documentId)); else notify.error("Could not remove it");
  }

  const setRow = (i: number, v: Partial<Insurer>) => setInsurers(insurers.map((r, j) => (j === i ? { ...r, ...v } : r)));
  const inputFor = (x: RfqField) => <Answer key={x.key} field={x} value={details[x.key] ?? ""} set={(v) => setDetails((d) => withIdv({ ...d, [x.key]: v }, x.key))} />;

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Section title="Requirement">
        <Field label="Category" required>
          {(id, d) => <SelectField id={id} aria-describedby={d} value={category} onChange={(e) => pickCategory(e.target.value)} className="w-full">{categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</SelectField>}
        </Field>
        <Field label="Policy nature" required>
          {(id, d) => (
            <SelectField id={id} aria-describedby={d} value={nature} onChange={(e) => {
              const next = e.target.value as RfqNature;
              setNature(next);
              // What the policy answers depends on what is being asked about it.
              if (from && next !== "new") void startFrom(from, next); else { setFrom(null); setRenewalOf(null); }
            }} className="w-full">{NATURES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>
          )}
        </Field>
        <Field label="Priority">
          {(id, d) => <SelectField id={id} aria-describedby={d} value={priority} onChange={(e) => setPriority(e.target.value as Priority)} className="w-full">{PRIORITIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>}
        </Field>
        <Field label="Send quote to client on">{(id, d) => <DateField id={id} aria-describedby={d} value={dates.quoteDueOn} onChange={(e) => setDates({ ...dates, quoteDueOn: e.target.value })} />}</Field>
        <Field label="Insurers to reply by">{(id, d) => <DateField id={id} aria-describedby={d} value={dates.replyBy} onChange={(e) => setDates({ ...dates, replyBy: e.target.value })} />}</Field>
        <Field label="Quotes valid until">{(id, d) => <DateField id={id} aria-describedby={d} value={dates.validTill} onChange={(e) => setDates({ ...dates, validTill: e.target.value })} />}</Field>
        {nature !== "new" && <PolicyPicker label={natureIn(nature)} own={policies} picked={from} fixedClient={client?.id ?? null} onPick={(p) => startFrom(p)} onClear={() => { setFrom(null); setRenewalOf(null); }} />}
      </Section>

      {creating && (
        <Section title="Client">
          {person ? (<>
            <Field label="Client name" required error={missing && !person.name.trim() ? "Enter the name" : null}>{(id, d, bad) => <input id={id} aria-describedby={d} aria-invalid={bad} className="input-base" value={person.name} onChange={(e) => setPerson({ ...person, name: e.target.value })} />}</Field>
            <Field label="Mobile" required error={missing && !person.mobile.trim() ? "Enter the mobile number" : null}>{(id, d, bad) => <PhoneField id={id} aria-describedby={d} aria-invalid={bad} value={person.mobile} onChange={(mobile) => setPerson({ ...person, mobile })} />}</Field>
            <Field label="Email">{(id, d) => <input id={id} aria-describedby={d} type="email" className="input-base" value={person.email} onChange={(e) => setPerson({ ...person, email: e.target.value })} />}</Field>
            <div><Button size="sm" variant="ghost" onClick={() => setPerson(null)}>Pick an existing client</Button></div>
          </>) : (<>
            <Field label="Client" required error={missing && !client ? "Pick the client" : null} className="sm:col-span-2">
              {() => (
                <InvestorLookup
                  value={client?.id ?? null} displayName={client?.name ?? null}
                  onSelect={(id, name) => { setClient({ id, name }); setMissing(false); }}
                  onClear={() => { setClient(null); setFrom(null); setRenewalOf(null); }}
                  onCreate={(q) => { const isNumber = /^[+0-9 -]{6,}$/.test(q); setPerson({ name: isNumber ? "" : q, mobile: isNumber ? q : "", email: "" }); }}
                />
              )}
            </Field>
            {client ? assignees.length > 0 && (
              <Field label="Assigned to">
                {(id, d) => (
                  <SelectField id={id} aria-describedby={d} value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className="w-full">
                    {me && !assignees.some((a) => a.id === me.id) && <option value={me.id}>{me.name}</option>}
                    {assignees.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </SelectField>
                )}
              </Field>
            ) : <div className="self-end"><Button icon={<Plus className="size-4" />} onClick={() => setPerson({ name: "", mobile: "", email: "" })}>New person</Button></div>}
          </>)}
        </Section>
      )}

      {sections.map((s) => (
        <Section key={s.title} title={s.title} below={s.table && (
          <TableEditor table={s.table} rows={schedules[s.table.key] ?? []} set={(rows) => setSchedules((all) => ({ ...all, [s.table!.key]: rows }))} />
        )}>
          {s.fields.map(inputFor)}
          {type === "group_health" && s.fields.some((x) => x.key === "lives") && !details.lives && liveCount(details) > 0 && (
            <div className="self-end"><Button size="sm" onClick={() => setDetails((d) => ({ ...d, lives: String(liveCount(d)) }))}>Use {liveCount(details)} lives</Button></div>
          )}
        </Section>
      ))}

      <Section title="Cover wanted" below={offered.length > 0 && <Chips legend="Add-ons" options={offered} value={covers} onChange={setCovers} />}>
        {(!NO_SUM.has(type) || sum) && (
          <Field label={life ? "Sum assured (₹)" : "Sum insured (₹)"} hint={!sum && tableSum ? `${formatMoneyFull(tableSum)} from the table` : undefined}>
            {(id, d) => <input id={id} aria-describedby={d} className="input-base" inputMode="decimal" value={sum} onChange={(e) => setSum(amount(e.target.value))} />}
          </Field>
        )}
      </Section>

      <section className="card-surface p-5">
        <h2 className="section-title mb-4">Documents</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {papersFor(type).map((p) => (
            <Paper key={p.slot} label={p.label}
              saved={papers.filter((x) => x.slot === p.slot)} picked={picked.filter((x) => x.slot === p.slot)}
              onAdd={(files) => setPicked((list) => [...list, ...files.map((file) => ({ slot: p.slot, file }))])}
              onDrop={(file) => setPicked((list) => list.filter((x) => x.file !== file))} onRemove={removePaper} />
          ))}
        </div>
      </section>

      <section className="card-surface p-5">
        <h2 className="section-title mb-4">Insurers</h2>
        <div className="space-y-3">
          {insurers.map((r, i) => (
            <div key={i} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
              <Field label={`Insurer ${i + 1}`}>
                {(id) => (r.fixed ? <input id={id} className="input-base" value={r.insurer} disabled />
                  : <InsurerField id={id} value={r.insurer} sections={life ? ["life"] : ["general"]} onChange={(v) => setRow(i, { insurer: v, email: r.email && r.email !== emailOf(r.insurer) ? r.email : emailOf(v) })} />)}
              </Field>
              <Field label="Email">
                {(id, d) => <input id={id} aria-describedby={d} className="input-base" value={r.email} placeholder="One or more, with a comma between" onChange={(e) => setRow(i, { email: e.target.value })} />}
              </Field>
              {r.fixed ? <span className="hidden sm:block sm:w-8" />
                : <button type="button" className="btn-icon mb-0.5" aria-label={`Remove insurer ${i + 1}`} title="Remove" onClick={() => setInsurers(insurers.length > 1 ? insurers.filter((_, j) => j !== i) : [{ insurer: "", email: "", fixed: false }])}><Trash2 className="size-4" /></button>}
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-3">
            {insurers.length < 20 && <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setInsurers([...insurers, { insurer: "", email: "", fixed: false }])}>Add insurer</Button>}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={listInsurers} onChange={(e) => setListInsurers(e.target.checked)} /> List the insurers on our RFQ PDF</label>
          </div>
        </div>
      </section>

      <Section title="Messages">
        <Field label="Message to insurers" hint="Goes with the RFQ." className="sm:col-span-2 lg:col-span-3">{(id, d) => <textarea id={id} aria-describedby={d} className="input-base" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
        <Field label="Notes for the team" className="sm:col-span-2 lg:col-span-3">{(id, d) => <textarea id={id} aria-describedby={d} className="input-base" rows={2} value={internalNotes} onChange={(e) => setInternalNotes(e.target.value)} />}</Field>
        <Field label="Payment link" className="sm:col-span-2">{(id, d) => <input id={id} aria-describedby={d} className="input-base" inputMode="url" placeholder="https://" value={paymentLink} onChange={(e) => setPaymentLink(e.target.value)} />}</Field>
      </Section>

      <div className="card-surface">
        <FormActions>
          <Button onClick={() => router.back()} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy}>{rfq ? "Save" : "Save RFQ"}</Button>
        </FormActions>
      </div>
    </form>
  );
}

function Section({ title, children, below }: { title: string; children: React.ReactNode; below?: React.ReactNode }) {
  return (
    <section className="card-surface p-5">
      <h2 className="section-title mb-4">{title}</h2>
      <div className="grid gap-4 empty:hidden sm:grid-cols-2 lg:grid-cols-3">{children}</div>
      {below && <div className="mt-4 first:mt-0">{below}</div>}
    </section>
  );
}

function Answer({ field: x, value, set }: { field: RfqField; value: string; set: (v: string) => void }) {
  return (
    <Field label={x.label} className={x.kind === "long" ? "sm:col-span-2 lg:col-span-3" : undefined}>
      {(id, d) => {
        if (x.key === "prev_insurer") return <InsurerField id={id} value={value} sections={["general"]} onChange={set} />;
        if (x.options) return (
          <SelectField id={id} aria-describedby={d} value={value} onChange={(e) => set(e.target.value)} className="w-full">
            <option value="">Choose</option>
            {/* An answer from before the list changed is kept. */}
            {[...x.options, ...(value && !x.options.includes(value) ? [value] : [])].map((o) => <option key={o} value={o}>{o}</option>)}
          </SelectField>
        );
        if (x.kind === "date") return <DateField id={id} aria-describedby={d} value={value} onChange={(e) => set(e.target.value)} />;
        if (x.kind === "long") return <textarea id={id} aria-describedby={d} className="input-base" rows={2} value={value} onChange={(e) => set(e.target.value)} />;
        const number = x.kind === "money" || x.kind === "number";
        return (<>
          <input id={id} aria-describedby={d} className="input-base" inputMode={number ? "decimal" : undefined} list={x.suggest ? `${id}-list` : undefined} value={value} onChange={(e) => set(number ? amount(e.target.value) : e.target.value)} />
          {x.suggest && <datalist id={`${id}-list`}>{x.suggest.map((o) => <option key={o} value={o} />)}</datalist>}
        </>);
      }}
    </Field>
  );
}

function TableEditor({ table: t, rows, set }: { table: RfqTable; rows: Rows; set: (rows: Rows) => void }) {
  const shown = rows.filter((r) => Object.values(r).some(Boolean));
  const change = (i: number, key: string, v: string) => set(rows.map((r, j) => (j === i ? { ...r, [key]: v } : r)));
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{t.title}</h3>
        {shown.length > 0 && <p className="text-xs tabular-nums text-muted-foreground">{t.totals(shown).map(([k, v]) => `${k}: ${v}`).join(" · ")}</p>}
      </div>
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="table-raw w-full min-w-max text-sm">
            <thead><tr>{t.columns.map((c) => <th key={c.key} className="pb-1 pr-2 text-left text-xs font-medium text-muted-foreground">{c.label}</th>)}<th className="relative"><span className="sr-only">Remove</span></th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  {t.columns.map((c) => (
                    <td key={c.key} className="min-w-32 py-1 pr-2 align-top">
                      {c.options ? (
                        <SelectField aria-label={`${c.label}, row ${i + 1}`} value={r[c.key] ?? ""} onChange={(e) => change(i, c.key, e.target.value)} className="w-full">
                          <option value="">Choose</option>
                          {[...c.options, ...(r[c.key] && !c.options.includes(r[c.key]) ? [r[c.key]] : [])].map((o) => <option key={o} value={o}>{o}</option>)}
                        </SelectField>
                      ) : (
                        <input aria-label={`${c.label}, row ${i + 1}`} className="input-base" inputMode={c.kind ? "decimal" : undefined} value={r[c.key] ?? ""} onChange={(e) => change(i, c.key, c.kind ? amount(e.target.value) : e.target.value)} />
                      )}
                    </td>
                  ))}
                  <td className="py-1"><button type="button" className="btn-icon" aria-label={`Remove row ${i + 1}`} title="Remove" onClick={() => set(rows.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length < MAX_ROWS && <Button size="sm" className="mt-1" icon={<Plus className="size-3.5" />} onClick={() => set([...rows, {}])}>{t.add}</Button>}
    </div>
  );
}

function Paper({ label, saved, picked, onAdd, onDrop, onRemove }: {
  label: string; saved: Array<{ documentId: string; name: string }>; picked: Picked[]; onAdd: (files: File[]) => void; onDrop: (file: File) => void; onRemove: (documentId: string) => void;
}) {
  const line = "flex items-center gap-2 text-xs text-foreground";
  return (
    <FileDrop className="rounded-lg border border-dashed border-border p-3">
      <label className="flex cursor-pointer items-center justify-between gap-2 text-sm font-medium">
        {label}
        <span className="inline-flex items-center gap-1 text-xs font-medium text-primary"><Upload className="size-3.5" aria-hidden /> Add</span>
        <input type="file" multiple accept={FILE_ACCEPT} className="sr-only" onChange={(e) => { onAdd([...(e.target.files ?? [])]); e.target.value = ""; }} />
      </label>
      {(saved.length > 0 || picked.length > 0) && (
        <ul className="mt-2 space-y-1">
          {saved.map((f) => <li key={f.documentId} className={line}><FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden /><span className="min-w-0 flex-1 truncate">{f.name}</span><button type="button" className="btn-icon" aria-label={`Remove ${f.name}`} title="Remove" onClick={() => onRemove(f.documentId)}><X className="size-3.5" /></button></li>)}
          {picked.map((f, i) => <li key={i} className={line}><FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden /><span className="min-w-0 flex-1 truncate">{f.file.name}</span><button type="button" className="btn-icon" aria-label={`Remove ${f.file.name}`} title="Remove" onClick={() => onDrop(f.file)}><X className="size-3.5" /></button></li>)}
        </ul>
      )}
    </FileDrop>
  );
}

/** The client's policies, or any found by policy or registration number. */
function PolicyPicker({ label, own, picked, fixedClient, onPick, onClear }: { label: string; own: PolicyChoice[]; picked: PolicyChoice | null; fixedClient: string | null; onPick: (p: PolicyChoice) => void; onClear: () => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<PolicyChoice[] | null>(null);
  const [busy, setBusy] = useState(false);
  const text = (p: PolicyChoice) => [p.policyNumber ?? "No number", p.insurer, typeLabel(p.policyType), p.regNo, p.dueOn ? `due ${formatDate(p.dueOn)}` : null].filter(Boolean).join(" · ");

  async function search() {
    setBusy(true);
    const res = await fetch(`/api/insurance/rfq/policies?q=${encodeURIComponent(q)}`).catch(() => null);
    setBusy(false);
    if (res?.ok) setFound(((await res.json()).policies as PolicyChoice[]).filter((p) => !fixedClient || p.investorId === fixedClient)); else notify.error("Could not search");
  }

  if (picked) return (
    <div className="flex items-center justify-between gap-3 rounded-lg bg-secondary/70 px-3 py-2 text-sm sm:col-span-2 lg:col-span-3">
      <span className="min-w-0"><span className="font-medium">{picked.client}</span> <span className="text-muted-foreground">{text(picked)}</span></span>
      <button type="button" className="btn-icon" aria-label="Clear the policy" title="Clear" onClick={onClear}><X className="size-4" /></button>
    </div>
  );
  const list = found ?? own;
  return (
    <div className="space-y-2 sm:col-span-2 lg:col-span-3">
      <Field label={label}>
        {(id, d) => (
          <div className="flex gap-2">
            <input id={id} aria-describedby={d} className="input-base" placeholder="Policy no. or registration no." value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) setFound(null); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void search(); } }} />
            <Button icon={<Search className="size-4" />} loading={busy} disabled={q.trim().length < 3} onClick={search}>Find</Button>
          </div>
        )}
      </Field>
      {list.length > 0 && (
        <ul className="max-h-56 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border">
          {list.map((p) => (
            <li key={p.id}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-secondary" onClick={() => onPick(p)}><span className="font-medium">{p.client}</span> <span className="text-muted-foreground">{text(p)}</span></button></li>
          ))}
        </ul>
      )}
      {found?.length === 0 && <p className="dash-empty text-sm">No policy found. Fill it in below.</p>}
    </div>
  );
}
