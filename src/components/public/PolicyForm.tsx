"use client";

/**
 * The client's insurance form, one section at a time, made for a phone. The
 * questions come from lib/insurance/issuance/forms.ts and are checked with the
 * rules the server uses. What is typed is kept in this browser tab until it is
 * sent (never a PAN, Aadhaar or a file); large photos are made smaller first.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, FileText, Plus, Upload, X } from "lucide-react";
import { DateField } from "@/components/ui/DateField";
import { PrivacyConsentCheckbox } from "@/components/privacy/PrivacyConsentCheckbox";
import type { PublicForm } from "@/lib/insurance/issuance/client-form";
import { type Answers, bmi, checkAnswers, fieldShown, type FileCount, type Problem, rowsOf, uploadsOwn } from "@/lib/insurance/issuance/form-check";
import type { FormField, FormSection } from "@/lib/insurance/issuance/forms";
import { cn } from "@/lib/utils";
import { PublicLinkMessage } from "./PublicLinkShell";
import { PhoneField } from "@/components/ui/PhoneField";

type Open = Extract<PublicForm, { state: "open" }>;
type Files = Record<string, File[]>;
const PER_FIELD = 4, FILE_MAX = 6 * 1024 * 1024, ALL_MAX = 15 * 1024 * 1024;
const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

/** A phone's photo is often 5 to 10 MB: a sharp 2000-pixel JPEG says the same. */
async function smaller(file: File): Promise<File> {
  if (!/^image\//.test(file.type) || (file.size < 1.2 * 1024 * 1024 && /^image\/(jpeg|png|webp)$/.test(file.type))) return file;
  try {
    const img = await createImageBitmap(file), scale = Math.min(1, 2000 / Math.max(img.width, img.height)), c = document.createElement("canvas");
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.82));
    return blob ? new File([blob], `${file.name.replace(/\.[^.]*$/, "") || "photo"}.jpg`, { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}
/** Nothing that identifies the person by number stays in the browser. */
const draftOf = (sections: FormSection[], a: Answers): Answers => {
  const secret = (f: FormField) => f.pattern === "pan" || f.pattern === "aadhaar" || f.type === "declaration";
  return Object.fromEntries(sections.flatMap((s) => s.fields).filter((f) => !secret(f) && a[f.k] !== undefined).map((f) => [f.k, f.type === "repeat" ? rowsOf(a[f.k]).map((r) => Object.fromEntries((f.fields ?? []).filter((x) => !secret(x)).map((x) => [x.k, r[x.k]]))) : a[f.k]]));
};

/** `preview`: the firm looks through its own form; nothing is checked, kept or sent. */
export function PolicyForm({ token, form, preview = false }: { token: string; form: Open; preview?: boolean }) {
  const { sections } = form, key = `policy-form:${token.slice(0, 16)}`;
  const [a, setA] = useState<Answers>(form.values), [files, setFiles] = useState<Files>({}), [at, setAt] = useState(-1);
  const [problems, setProblems] = useState<Problem[]>([]), [consent, setConsent] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [done, setDone] = useState(false);
  const top = useRef<HTMLHeadingElement>(null);
  const count: FileCount = useMemo(() => Object.fromEntries(Object.entries(files).filter(([, x]) => x.length).map(([k, x]) => [k, x.length])), [files]);

  useEffect(() => { if (!preview) try { const had = sessionStorage.getItem(key); if (had) setA((now) => ({ ...now, ...JSON.parse(had) })); } catch { /* a browser that keeps nothing */ } }, [key, preview]);
  useEffect(() => { if (at >= 0 && !done && !preview) try { sessionStorage.setItem(key, JSON.stringify(draftOf(sections, a))); } catch { /* the same */ } }, [a, at, done, key, preview, sections]);
  const go = (n: number) => { setAt(n); setError(""); requestAnimationFrame(() => { window.scrollTo({ top: 0 }); top.current?.focus(); }); };
  const set = (k: string, v: unknown) => { setA((now) => ({ ...now, [k]: v })); setProblems((p) => p.filter((x) => x.k !== k && !x.k.startsWith(`${k}.`))); };
  const addFile = async (k: string, picked: FileList | null) => {
    setError("");
    for (const raw of Array.from(picked ?? [])) {
      const f = await smaller(raw);
      if (f.size > FILE_MAX) { setError(`${raw.name} is larger than 6 MB. Please take a smaller photo.`); continue; }
      setFiles((now) => ((now[k]?.length ?? 0) >= PER_FIELD ? now : { ...now, [k]: [...(now[k] ?? []), f] }));
    }
    setProblems((p) => p.filter((x) => x.k !== k));
  };
  const show = (found: Problem[]) => {
    setProblems(found);
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-problem] input, [data-problem] textarea, [data-problem] button, [data-problem]")?.focus());
  };
  const inSection = (s: FormSection, list: Problem[]) => { const own = new Set(s.fields.map((f) => f.k)); return list.filter((p) => own.has(p.k.split(".")[0])); };

  async function next() {
    if (preview) return at < sections.length - 1 ? go(at + 1) : setDone(true);
    // Checked against every answer, since a question can depend on another section.
    const here = inSection(sections[at], checkAnswers(form, a, count, form.onFile));
    if (here.length) return show(here);
    if (at < sections.length - 1) return go(at + 1);
    const all = checkAnswers(form, a, count, form.onFile);
    if (all.length) { go(sections.findIndex((s) => inSection(s, all).length)); return setTimeout(() => show(all), 50); }
    if (!consent) return setError("Please agree to the privacy notice.");
    if (Object.values(files).flat().reduce((n, f) => n + f.size, 0) > ALL_MAX) return setError("The files are over 15 MB together. Please use smaller photos.");
    setBusy(true); setError("");
    try {
      const body = new FormData();
      body.set("data", JSON.stringify(a)); body.set("privacyConsent", "true");
      for (const [k, list] of Object.entries(files)) for (const f of list) body.append(k, f, f.name);
      const res = await fetch(`/api/public/insurance-form/${token}`, { method: "POST", body }), j = await res.json().catch(() => ({}));
      if (res.ok) { try { sessionStorage.removeItem(key); } catch { /* nothing kept */ } window.scrollTo({ top: 0 }); return setDone(true); }
      if (Array.isArray(j.problems) && j.problems.length) { const first = sections.findIndex((s) => inSection(s, j.problems).length); if (first >= 0) go(first); setTimeout(() => show(j.problems), 50); }
      setError(j.error ?? "Please try again.");
    } catch {
      setError("Please check your connection and try again. Your answers are still here.");
    } finally {
      setBusy(false);
    }
  }

  if (done) return <PublicLinkMessage title="Thank you. We have your form." text={`We will send it to ${form.insurer || "the insurer"} and tell you the next step.`} />;
  if (at < 0) {
    return (
      <div className="rounded-lg bg-white p-5 shadow sm:p-6">
        <h1 className="text-xl font-semibold">{form.label}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{[form.client, form.insurer, form.plan].filter(Boolean).join(" · ")}</p>
        <p className="mt-4 text-sm">About {form.minutes} minutes.</p>
        {form.needs.length > 0 && (<><h2 className="mt-4 text-sm font-semibold">Keep these ready</h2><ul className="mt-2 space-y-1.5 text-sm">{form.needs.map((n) => <li key={n} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />{n}</li>)}</ul></>)}
        <button type="button" className="btn-primary mt-6 w-full" onClick={() => go(0)}>Start</button>
      </div>
    );
  }
  const s = sections[at], isLast = at === sections.length - 1;
  return (
    <form noValidate className="rounded-lg bg-white p-5 shadow sm:p-6" onSubmit={(e) => { e.preventDefault(); void next(); }}>
      <div className="flex items-center justify-between text-xs text-muted-foreground"><span>{form.label}</span><span className="tabular-nums">{at + 1} of {sections.length}</span></div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={sections.length} aria-valuenow={at + 1}><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${((at + 1) / sections.length) * 100}%` }} /></div>
      <h1 ref={top} tabIndex={-1} className="mt-5 text-lg font-semibold outline-none">{s.title}</h1>
      {s.help && <p className="mt-1 text-sm text-muted-foreground">{s.help}</p>}
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {s.fields.filter((f) => fieldShown(f, a)).map((f) => <Question key={f.k} f={f} a={a} set={set} files={files} addFile={addFile} dropFile={(k, i) => setFiles((now) => ({ ...now, [k]: now[k].filter((_, j) => j !== i) }))} problems={problems} onFile={form.onFile} />)}
        <Weight a={a} fields={s.fields} />
      </div>
      {isLast && <div className="mt-6 border-t pt-4"><PrivacyConsentCheckbox tenantId={form.tenantId} firmName={form.firm} source="insurance_form" checked={consent} onChange={setConsent} /></div>}
      {(error || problems.length > 0) && <p role="alert" className="mt-4 text-sm text-destructive">{error || `${problems.length} answer${problems.length === 1 ? "" : "s"} to complete above.`}</p>}
      <div className="mt-6 flex gap-2">
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => go(at - 1)}>Back</button>
        <button type="submit" className="btn-primary flex-1" disabled={busy}>{busy ? "Sending…" : isLast ? "Send" : "Next"}</button>
      </div>
    </form>
  );
}

function Weight({ a, fields }: { a: Answers; fields: FormField[] }) {
  const h = fields.find((f) => /^height/.test(f.k)), w = fields.find((f) => /^weight/.test(f.k)), n = h && w ? bmi(a[h.k], a[w.k]) : null;
  return n ? <p className="text-sm text-muted-foreground sm:col-span-2">BMI {n}</p> : null;
}

type QuestionProps = { f: FormField; a: Answers; set: (k: string, v: unknown) => void; files: Files; addFile: (k: string, l: FileList | null) => void; dropFile: (k: string, i: number) => void; problems: Problem[]; onFile: string[] };
function Question({ f, a, set, files, addFile, dropFile, problems, onFile }: QuestionProps) {
  const msg = problems.find((p) => p.k === f.k)?.msg;
  if (f.type === "file" && f.perMember) {
    const people = rowsOf(a[f.perMember]);
    return <>{people.map((row, i) => (uploadsOwn(f, row) ? <Uploads key={i} k={`${f.k}.${i}`} label={`${f.docName ?? f.label}: ${text(row.name) || `Person ${i + 1}`}`} req={!!f.req} help={i ? undefined : f.help} files={files} addFile={addFile} dropFile={dropFile} msg={problems.find((p) => p.k === `${f.k}.${i}`)?.msg} /> : null))}</>;
  }
  if (f.type === "file") return <Uploads k={f.k} label={f.label} req={!!f.req} help={f.help} files={files} addFile={addFile} dropFile={dropFile} msg={msg} />;
  if (f.type === "declaration") {
    return (
      <div className="sm:col-span-2" data-problem={msg ? "" : undefined}>
        <label className="flex items-start gap-2.5 text-sm"><input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={a[f.k] === true} aria-invalid={!!msg} onChange={(e) => set(f.k, e.target.checked)} /><span>{f.label}</span></label>
        {msg && <p className="mt-1 text-xs text-destructive">{msg}</p>}
      </div>
    );
  }
  if (f.type === "repeat") {
    const min = f.min ?? 1, rows: Answers[] = rowsOf(a[f.k]).length ? rowsOf(a[f.k]) : f.req ? Array.from({ length: min }, () => ({})) : [], put = (next: Answers[]) => set(f.k, next);
    return (
      <div className="space-y-3 sm:col-span-2" data-problem={msg ? "" : undefined}>
        {rows.map((row, i) => (
          <fieldset key={i} className="rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">{f.label} {i + 1}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {(f.fields ?? []).filter((x) => fieldShown(x, row)).map((x) => <Control key={x.k} f={x} id={`${f.k}-${i}-${x.k}`} value={row[x.k]} msg={problems.find((p) => p.k === `${f.k}.${i}.${x.k}`)?.msg} onChange={(v) => put(rows.map((r, j) => (j === i ? { ...r, [x.k]: v } : r)))} />)}
              <Weight a={row} fields={f.fields ?? []} />
            </div>
            {rows.length > (f.req ? min : 0) && <button type="button" className="mt-2 inline-flex min-h-6 items-center gap-1 text-xs text-muted-foreground hover:text-destructive" onClick={() => put(rows.filter((_, j) => j !== i))}><X className="size-3.5" aria-hidden /> Remove</button>}
          </fieldset>
        ))}
        {rows.length < (f.max ?? 20) && <button type="button" className="btn-secondary inline-flex items-center gap-1.5" onClick={() => put([...rows, {}])}><Plus className="size-4" aria-hidden /> {rows.length ? "Add another" : `Add: ${f.label}`}</button>}
        {f.help && <p className="text-xs text-muted-foreground">{f.help}</p>}
        {msg && <p className="text-xs text-destructive">{msg}</p>}
      </div>
    );
  }
  const have = onFile.includes(f.k);
  return <Control f={have ? { ...f, req: false, help: "We have it on record. Fill it only if it has changed." } : f} id={f.k} value={a[f.k]} msg={msg} onChange={(v) => set(f.k, v)} />;
}

function Control({ f, id, value, msg, onChange }: { f: FormField; id: string; value: unknown; msg?: string; onChange: (v: string) => void }) {
  const at = `q-${id}`, note = [f.help && `${at}-help`, msg && `${at}-bad`].filter(Boolean).join(" ") || undefined, v = text(value);
  const same = { id: at, "aria-invalid": !!msg, "aria-describedby": note };
  return (
    <div className={cn("min-w-0", f.type === "textarea" && "sm:col-span-2")} data-problem={msg ? "" : undefined}>
      <label htmlFor={at} className="block text-sm font-medium">{f.label}{f.req && <span className="ml-0.5 text-destructive" aria-hidden>*</span>}</label>
      <div className="mt-1.5">
        {f.type === "yesno" ? (
          <div className="flex gap-2" role="radiogroup" id={at} aria-label={f.label}>{["Yes", "No"].map((o) => <button key={o} type="button" role="radio" aria-checked={v === o} className={cn("min-h-10 flex-1 rounded-lg border px-4 text-sm font-medium", v === o ? "border-primary bg-primary text-primary-foreground" : "bg-white hover:bg-secondary")} onClick={() => onChange(o)}>{o}</button>)}</div>
        ) : f.type === "select" ? <select {...same} className="input-base w-full" value={v} onChange={(e) => onChange(e.target.value)}><option value="">Choose</option>{f.options!.map((o) => <option key={o}>{o}</option>)}</select>
          : f.type === "textarea" ? <textarea {...same} rows={3} maxLength={4000} className="input-base w-full" value={v} onChange={(e) => onChange(e.target.value)} />
          : f.type === "date" ? <DateField id={at} aria-describedby={note} value={v} onChange={(e) => onChange(e.target.value)} />
          : f.type === "tel" ? <PhoneField {...same} value={v} onChange={onChange} autoComplete="tel" />
          : <input {...same} className="input-base w-full" value={v} maxLength={300} type={f.type === "email" ? "email" : "text"} inputMode={f.type === "number" ? "decimal" : f.pattern === "aadhaar" || f.pattern === "pincode" ? "numeric" : undefined}
              autoComplete={f.pattern ? "off" : undefined} autoCapitalize={f.pattern === "pan" || f.pattern === "gstin" ? "characters" : undefined} onChange={(e) => onChange(e.target.value)} />}
      </div>
      {f.help && <p id={`${at}-help`} className="mt-1 text-xs text-muted-foreground">{f.help}</p>}
      {msg && <p id={`${at}-bad`} className="mt-1 text-xs text-destructive">{msg}</p>}
    </div>
  );
}

function Uploads({ k, label, req, help, files, addFile, dropFile, msg }: { k: string; label: string; req: boolean; help?: string; msg?: string } & Pick<QuestionProps, "files" | "addFile" | "dropFile">) {
  const mine = files[k] ?? [], id = `q-${k.replace(".", "-")}`;
  return (
    <div className="sm:col-span-2" data-problem={msg ? "" : undefined}>
      <span className="block text-sm font-medium" id={`${id}-label`}>{label}{req && <span className="ml-0.5 text-destructive" aria-hidden>*</span>}</span>
      {help && <p className="mt-0.5 text-xs text-muted-foreground">{help}</p>}
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        {mine.map((f, i) => <span key={`${f.name}${i}`} className="inline-flex max-w-full items-center gap-1.5 rounded-lg bg-secondary px-2.5 py-1.5 text-sm"><FileText className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{f.name}</span><button type="button" aria-label={`Remove ${f.name}`} className="grid size-6 place-items-center" onClick={() => dropFile(k, i)}><X className="size-3.5" /></button></span>)}
        {mine.length < PER_FIELD && (
          <label className="btn-secondary inline-flex cursor-pointer items-center gap-2 focus-within:ring-2 focus-within:ring-ring"><Upload className="size-4" aria-hidden /> {mine.length ? "Add another" : "Photo or PDF"}
            <input id={id} type="file" className="sr-only" aria-labelledby={`${id}-label`} multiple accept="application/pdf,image/*" onChange={(e) => { addFile(k, e.target.files); e.target.value = ""; }} />
          </label>
        )}
      </div>
      {msg && <p className="mt-1 text-xs text-destructive">{msg}</p>}
    </div>
  );
}
