"use client";

import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { RmSelector } from "@/components/common/RmSelector";
import { SelectField } from "@/components/ui/SelectField";
import { InvestorLookup } from "@/components/common/InvestorLookup";
import { FamilyRequestPicker, type FamilyChoice } from "@/components/service-requests/FamilyRequestPicker";
import { DateTimeField } from "@/components/ui/DateTimeField";
import { fromIstInput, istNowInput } from "@/lib/dates/ist-input";

const TYPES = [
  { key: "nominee_update", label: "Nominee update" },
  { key: "bank_update", label: "Bank update" },
  { key: "mobile_update", label: "Mobile update" },
  { key: "email_update", label: "Email update" },
  { key: "kyc_update", label: "KYC update" },
  { key: "minor_to_major", label: "Minor → Major" },
  { key: "capital_gain_report", label: "Capital gain report" },
  { key: "statement_request", label: "Statement request" },
  { key: "redemption_request", label: "Redemption request" },
  { key: "switch_request", label: "Switch request" },
  { key: "transmission_case", label: "Transmission case" },
  { key: "folio_correction", label: "Folio correction" },
  { key: "complaint", label: "Complaint" },
  { key: "other", label: "Other" },
];

// Mirrors SEBI_COMPLAINT_CATEGORIES / COMPLAINT_SOURCES in db/schema (can't
// import server schema into a client component).
const SEBI_CATEGORIES = [
  { value: "service", label: "Service / TAT" },
  { value: "mis_selling", label: "Mis-selling" },
  { value: "transaction", label: "Transaction / order" },
  { value: "fee", label: "Fee / commission" },
  { value: "kyc", label: "KYC / documents" },
  { value: "communication", label: "Communication / statements" },
  { value: "other", label: "Other" },
];
const COMPLAINT_SOURCES = [
  { value: "direct", label: "Direct (client)" },
  { value: "scores", label: "SCORES (SEBI)" },
  { value: "amfi", label: "AMFI" },
  { value: "amc", label: "AMC" },
  { value: "email", label: "Email" },
  { value: "phone", label: "Phone" },
  { value: "walk_in", label: "Walk-in" },
  { value: "website", label: "Website form" },
  { value: "other", label: "Other" },
];

export function NewServiceRequestForm({ familyMode = false }: { familyMode?: boolean }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialType = searchParams.get("type") === "complaint" ? "complaint" : "kyc_update";
  // The moment the form opens on; left alone, the server stamps the real "now".
  const [receivedDefault] = useState(() => istNowInput());
  const [form, setForm] = useState({
    receivedAt: receivedDefault,
    investorId: "",
    type: initialType,
    subject: "",
    description: "",
    priority: "normal",
    channel: "phone",
    sebiCategory: "service",
    sebiSubCategory: "",
    complaintSource: "direct",
    scoresRefNo: "",
    assignedToUserId: "",
  });
  const [investorName, setInvestorName] = useState<string | null>(null);
  // Firms with the family switch: a family (whole, or chosen people) instead of one client.
  const [forFamily, setForFamily] = useState(familyMode);
  const [familyChoice, setFamilyChoice] = useState<FamilyChoice>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [subjectTouched, setSubjectTouched] = useState(false);
  // A subject someone else can act on. Six characters is the floor: "ZKZYc",
  // a real ticket's entire subject, is five.
  const SUBJECT_MIN = 6;
  const subjectLen = form.subject.trim().length;
  const subjectOk = subjectLen >= SUBJECT_MIN;


  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!subjectOk) {
      setSubjectTouched(true);
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/service-requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          investorId: forFamily ? undefined : form.investorId || undefined,
          familyId: forFamily ? familyChoice?.familyId : undefined,
          memberIds: forFamily ? familyChoice?.memberIds : undefined,
          type: form.type,
          subject: form.subject.trim(),
          description: form.description,
          priority: form.priority,
          channel: form.channel,
          sebiCategory: form.type === "complaint" ? form.sebiCategory || undefined : undefined,
          sebiSubCategory: form.type === "complaint" ? form.sebiSubCategory || undefined : undefined,
          complaintSource: form.type === "complaint" ? form.complaintSource || undefined : undefined,
          scoresRefNo:
            form.type === "complaint" && form.complaintSource === "scores"
              ? form.scoresRefNo || undefined
              : undefined,
          assignedToUserId: form.assignedToUserId || undefined,
          receivedAt: form.receivedAt && form.receivedAt !== receivedDefault ? fromIstInput(form.receivedAt) ?? undefined : undefined,
        }),
      });
      const j = await res.json();
      if (!res.ok) {
        setErr(j.error ?? "Create failed");
        return;
      }
      router.push(form.type === "complaint" ? "/dashboard/complaints" : "/dashboard/service-requests");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 max-w-2xl">
<PageHeaderCard title={<>New service request</>} />
<form onSubmit={submit} className="border rounded-lg bg-card p-5 space-y-3">
        {forFamily ? (
          <div>
            <div className="flex items-center justify-between mb-1">
              <div className="text-xs font-medium">Family</div>
              <button type="button" onClick={() => setForFamily(false)} className="text-2xs text-primary hover:underline">
                Client without a family? Search a single client
              </button>
            </div>
            <FamilyRequestPicker onChange={setFamilyChoice} />
          </div>
        ) : (
          <label className="block">
            <div className="flex items-center justify-between mb-1">
              <div className="text-xs font-medium">Investor</div>
              {familyMode && (
                <button type="button" onClick={() => setForFamily(true)} className="text-2xs text-primary hover:underline">
                  Search a family instead
                </button>
              )}
            </div>
            {/* Was a <select> of the first 200 clients — unusable at this scale
                (the largest firm here has 10,341). InvestorLookup searches the
                whole book server-side. */}
            <InvestorLookup
              value={form.investorId || null}
              displayName={investorName}
              onSelect={(id, name) => { setForm((f) => ({ ...f, investorId: id })); setInvestorName(name); }}
              onClear={() => { setForm((f) => ({ ...f, investorId: "" })); setInvestorName(null); }}
              placeholder="Search a client by name, PAN or phone — or leave blank for a general request"
            />
          </label>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block">
            <div className="text-xs font-medium mb-1">Type<span className="text-rose-600">*</span></div>
            <SelectField value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="w-full">
              {TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </SelectField>
          </label>
          <label className="block">
            <div className="text-xs font-medium mb-1">Priority</div>
            <SelectField value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className="w-full">
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </SelectField>
          </label>
        </div>
        <label className="block">
          <div className="text-xs font-medium mb-1">Subject<span className="text-rose-600">*</span></div>
          <input
            value={form.subject}
            onChange={(e) => setForm({ ...form, subject: e.target.value })}
            onBlur={() => setSubjectTouched(true)}
            required
            minLength={SUBJECT_MIN}
            placeholder="e.g. Update bank account on folio 12345"
            aria-invalid={subjectTouched && !subjectOk}
            aria-describedby="sr-subject-help"
            className={`w-full border rounded-md px-3 py-2 text-sm bg-background ${subjectTouched && !subjectOk ? "border-destructive" : ""}`}
          />
          <div id="sr-subject-help" className={`mt-1 text-2xs ${subjectTouched && !subjectOk ? "text-destructive" : "text-muted-foreground"}`}>
            {subjectTouched && !subjectOk
              ? `Describe the request in at least ${SUBJECT_MIN} characters (${subjectLen} so far).`
              : "What the client needs, in a few words — this is what the team sees in the list."}
          </div>
        </label>
        <label className="block">
          <div className="text-xs font-medium mb-1">Description</div>
          <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={4} className="w-full border rounded-md px-3 py-2 text-sm bg-background" />
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="block">
            <div className="text-xs font-medium mb-1">Request received date &amp; time</div>
            <DateTimeField value={form.receivedAt} onChange={(e) => setForm({ ...form, receivedAt: e.target.value })} className="w-full" />
            <div className="mt-1 text-2xs text-muted-foreground">When the client asked. Now unless you change it.</div>
          </div>
          <label className="block">
            <div className="text-xs font-medium mb-1">Channel</div>
            <SelectField value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })} className="w-full">
              <option value="phone">Phone</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="email">Email</option>
              <option value="in_person">In person</option>
              <option value="form">Web form</option>
            </SelectField>
          </label>
          <label className="block">
            <div className="text-xs font-medium mb-1">
              Assign to
              <span className="ml-1 text-2xs text-muted-foreground font-normal">
                · defaults to you
              </span>
            </div>
            <RmSelector
              value={form.assignedToUserId || null}
              onChange={(id) => setForm({ ...form, assignedToUserId: id ?? "" })}
              placeholder="— Assign to myself —"
            />
          </label>
        </div>
        {form.type === "complaint" && (
          <div className="rounded-md border border-amber-200 bg-amber-50/40 p-3 space-y-3">
            <div className="text-xs font-semibold text-amber-800">SEBI complaint register</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <div className="text-xs font-medium mb-1">SEBI category<span className="text-rose-600">*</span></div>
                <SelectField value={form.sebiCategory} onChange={(e) => setForm({ ...form, sebiCategory: e.target.value })} className="w-full">
                  {SEBI_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </SelectField>
              </label>
              <label className="block">
                <div className="text-xs font-medium mb-1">Sub-category</div>
                <input value={form.sebiSubCategory} onChange={(e) => setForm({ ...form, sebiSubCategory: e.target.value })} placeholder="e.g. Scheme switch, NAV dispute" className="w-full border rounded-md px-3 py-2 text-sm bg-background" />
              </label>
              <label className="block">
                <div className="text-xs font-medium mb-1">Source</div>
                <SelectField value={form.complaintSource} onChange={(e) => setForm({ ...form, complaintSource: e.target.value })} className="w-full">
                  {COMPLAINT_SOURCES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </SelectField>
              </label>
              {form.complaintSource === "scores" && (
                <label className="block">
                  <div className="text-xs font-medium mb-1">SCORES ref no</div>
                  <input value={form.scoresRefNo} onChange={(e) => setForm({ ...form, scoresRefNo: e.target.value })} placeholder="e.g. 2026/0001234" className="w-full border rounded-md px-3 py-2 text-sm bg-background" />
                </label>
              )}
            </div>
            <p className="text-2xs text-amber-700">A complaint must be resolved within 21 days.</p>
          </div>
        )}
        {err && <div className="text-sm text-rose-600">{err}</div>}
        <div className="flex justify-end gap-2 pt-2 border-t">
          <Link href="/dashboard/service-requests" className="rounded-md border px-4 py-2 text-sm">Cancel</Link>
          <button disabled={busy || !subjectOk || (forFamily && !!familyMode && !familyChoice)} className="rounded-md bg-primary text-primary-foreground px-4 py-2 text-sm font-medium disabled:opacity-50">
            {busy ? "Creating…" : forFamily && familyChoice && familyChoice.people > 1 ? `Create ${familyChoice.people} requests` : "Create request"}
          </button>
        </div>
      </form>
</div>
  );
}
