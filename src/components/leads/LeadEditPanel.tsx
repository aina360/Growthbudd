"use client";

/**
 * In-place edit panel for the Lead detail page.
 *
 * Renders the "Lead details" + "Source attribution" + "Internal notes" cards
 * as read-only by default. Clicking "Edit" swaps them for editable inputs;
 * Save patches the lead via /api/leads/[id] and refreshes the route.
 *
 * Only fields the spec calls out as editable show inputs — `lastFollowUpAt`,
 * `convertedAt`, `lostAt`, `createdAt` stay read-only (set by the backend).
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Save, X, Loader2 } from "lucide-react";
import { formatDate } from "@/lib/format";
import { DateField } from "@/components/ui/DateField";
import { RecordNotes } from "@/components/common/RecordNotes";
import { leadSourceLabel } from "@/lib/leads/sources";
import { LEAD_TYPE_KEYS, LEAD_TYPE_LABELS } from "@/lib/leads/conversion";
import { panProblem } from "@/lib/leads/pan-field";
import { useFirmFlag } from "@/components/common/FirmFlags";
import { RmSelector } from "@/components/common/RmSelector";
import { LEAD_EDIT_EVENT } from "@/components/leads/LeadEditAssign";
import { ProductOptions } from "@/components/leads/insurance/ProductOptions";
import { INSURANCE_LEADS_FLAG, POLICY_NATURES } from "@/lib/insurance/leads/core";

/** "Existing Client Reference" was a second Client Referral; an old lead opens as Client Referral. */
const editableSource = (s: string | null | undefined) => (s === "existing_client" ? "referral" : s ?? "manual");

const SOURCES = [
  ["referral", "Client Referral"],
  ["website", "Website"],
  ["social_media", "Social Media"],
  ["webinar", "Webinar"],
  ["seminar", "Seminar"],
  ["walk_in", "Walk-in"],
  ["google", "Google"],
  ["cold_call", "Cold Call"],
  ["other", "Other"],
  ["meta_ads", "Meta Ads"],
  ["linkedin", "LinkedIn"],
  ["youtube", "YouTube"],
  ["event", "Event"],
  ["manual", "Manual"],
] as const;

export function LeadEditPanel({ lead, ownerName = null, canReassign = false, keepsLead = true }: {
  lead: any;
  /** The assigned RM's name. */
  ownerName?: string | null;
  /** May this person hand the lead to someone else (lib/leads/assign-rule, as the API asks)? */
  canReassign?: boolean;
  /** False for someone who sees only their own leads: once given away it is no longer theirs to open. */
  keepsLead?: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const isConverted = !!lead.convertedInvestorId;
  const insuranceFirm = useFirmFlag(INSURANCE_LEADS_FLAG);

  const fromLead = () => ({
    name: lead.name ?? "",
    ownerId: lead.ownerId ?? "",
    leadType: lead.leadType ?? "",
    insuranceProduct: lead.insuranceProduct ?? "",
    policyNature: lead.policyNature ?? "New",
    companyName: lead.companyName ?? "",
    doNotContact: lead.doNotContact === true,
    email: lead.email ?? "",
    phone: lead.phone ?? "",
    pan: lead.pan ?? "",
    city: lead.city ?? "",
    source: editableSource(lead.source),
    sourceCampaign: lead.sourceCampaign ?? "",
    intendedAmount: lead.intendedAmount ?? "",
    score: String(lead.score ?? ""),
    nextFollowUpAt: lead.nextFollowUpAt ? toDateInput(lead.nextFollowUpAt) : "",
    followUpNotes: lead.followUpNotes ?? "",
    notes: lead.notes ?? "",
    lostReason: lead.lostReason ?? "",
  });
  const [form, setForm] = useState(fromLead);

  /** Start from the record as it is now: a note added or edited since the page
   *  opened must not be overwritten by Save. */
  function startEditing() {
    setForm(fromLead());
    setEditing(true);
  }

  // The page header's Edit button. Already editing: keep what is typed.
  const openRef = useRef(() => {});
  openRef.current = () => { if (!isConverted && !editing) startEditing(); };
  useEffect(() => {
    const on = () => openRef.current();
    window.addEventListener(LEAD_EDIT_EVENT, on);
    return () => window.removeEventListener(LEAD_EDIT_EVENT, on);
  }, []);

  function set<K extends keyof typeof form>(k: K, v: (typeof form)[K]) {
    setForm((s) => ({ ...s, [k]: v }));
  }

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const badPan = panProblem(form.pan);
      if (badPan) { setErr(badPan); return; }
      const payload: any = {
        name: form.name,
        // Sent only when changed, so a save never undoes someone else's reassignment.
        ...(canReassign && form.ownerId && form.ownerId !== (lead.ownerId ?? "") ? { ownerId: form.ownerId } : {}),
        leadType: form.leadType || null,
        email: form.email || "",
        phone: form.phone || undefined,
        // "" clears it (the API turns a blank into no PAN).
        pan: form.pan.trim().toUpperCase(),
        city: form.city || undefined,
        source: form.source,
        sourceCampaign: form.sourceCampaign || undefined,
        intendedAmount: form.intendedAmount || undefined,
        followUpNotes: form.followUpNotes || undefined,
        notes: form.notes || undefined,
        ...(insuranceFirm ? {
          insuranceProduct: form.insuranceProduct || null,
          policyNature: form.insuranceProduct ? form.policyNature : null,
          companyName: form.companyName.trim() || null,
          doNotContact: form.doNotContact,
        } : {}),
      };
      if (form.nextFollowUpAt) payload.nextFollowUpAt = new Date(form.nextFollowUpAt).toISOString();
      if (lead.stage === "lost") payload.lostReason = form.lostReason;

      const res = await fetch(`/api/leads/${lead.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const j = await res.json();
      if (!res.ok) {
        setErr(j.error ?? `Save failed (${res.status})`);
        return;
      }
      setEditing(false);
      if (payload.ownerId && !keepsLead) router.push("/dashboard/leads");
      else router.refresh();
    } finally {
      setBusy(false);
    }
  }

  function cancel() {
    setForm(fromLead());
    setEditing(false);
    setErr(null);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Lead record
        </h2>
        {isConverted ? (
          <span className="text-xs text-muted-foreground italic bg-secondary/50 px-2 py-1 rounded">
            ReadOnly · Converted to client
          </span>
        ) : !editing ? (
          <button
            onClick={startEditing}
            className="rounded-md border px-3 py-1.5 text-sm flex items-center gap-1.5 hover:bg-accent"
          >
            <Pencil className="size-3.5" /> Edit lead
          </button>
        ) : (
          <div className="flex gap-2">
            <button
              onClick={cancel}
              disabled={busy}
              className="rounded-md border px-3 py-1.5 text-sm flex items-center gap-1.5 hover:bg-accent disabled:opacity-50"
            >
              <X className="size-3.5" /> Cancel
            </button>
            <button
              onClick={save}
              disabled={busy}
              className="rounded-md bg-primary text-primary-foreground px-3 py-1.5 text-sm font-medium flex items-center gap-1.5 disabled:opacity-50"
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
              {busy ? "Saving…" : "Save changes"}
            </button>
          </div>
        )}
      </div>

      {err && (
        <div className="border border-rose-300 bg-rose-50 text-rose-900 rounded-md p-2 text-sm">{err}</div>
      )}

      <div className="grid grid-cols-2 gap-4">
        {/* ----------------- Lead details ----------------- */}
        <div className="border rounded-lg bg-card p-5 space-y-3">
          <h3 className="font-semibold">Lead details</h3>

          <Row label="Lead name">
            {editing ? (
              <input
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
                className="w-full border rounded-md px-2 py-1 text-sm bg-background"
              />
            ) : (
              <span className="font-medium">{lead.name}</span>
            )}
          </Row>

          <Row label="Assigned RM">
            {editing && canReassign ? (
              <RmSelector value={form.ownerId} onChange={(id) => set("ownerId", id ?? "")} allowClear={false} placeholder="Choose an RM" className="w-full text-sm" />
            ) : (
              <span>
                {ownerName ?? "—"}
                {editing && <span className="ml-2 text-xs text-muted-foreground">Only someone who can edit all leads can reassign it.</span>}
              </span>
            )}
          </Row>

          <Row label="Lead type">
            {editing ? (
              <select
                value={form.leadType}
                onChange={(e) => set("leadType", e.target.value)}
                className="w-full border rounded-md px-2 py-1 text-sm bg-background"
              >
                <option value="">Not set</option>
                {LEAD_TYPE_KEYS.map((k) => (
                  <option key={k} value={k}>{LEAD_TYPE_LABELS[k]}</option>
                ))}
              </select>
            ) : (
              <span>{LEAD_TYPE_LABELS[lead.leadType as keyof typeof LEAD_TYPE_LABELS] ?? "—"}</span>
            )}
          </Row>

          {insuranceFirm && (
            <>
              <Row label="Insurance product">
                {editing ? (
                  <select value={form.insuranceProduct} onChange={(e) => set("insuranceProduct", e.target.value)} className="w-full border rounded-md px-2 py-1 text-sm bg-background">
                    <option value="">Not an insurance lead</option>
                    <ProductOptions />
                  </select>
                ) : (
                  <span>{lead.insuranceProduct ?? "—"}</span>
                )}
              </Row>
              {(editing ? form.insuranceProduct : lead.insuranceProduct) && (
                <Row label="Policy nature">
                  {editing ? (
                    <select value={form.policyNature} onChange={(e) => set("policyNature", e.target.value)} className="w-full border rounded-md px-2 py-1 text-sm bg-background">
                      {POLICY_NATURES.map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  ) : (
                    <span>{lead.policyNature ?? "—"}</span>
                  )}
                </Row>
              )}
              <Row label="Company">
                {editing ? (
                  <input value={form.companyName} maxLength={200} onChange={(e) => set("companyName", e.target.value)} className="w-full border rounded-md px-2 py-1 text-sm bg-background" />
                ) : (
                  <span>{lead.companyName ?? "—"}</span>
                )}
              </Row>
              {(editing || lead.doNotContact) && (
                <Row label="Do not contact">
                  {editing ? (
                    <input type="checkbox" aria-label="Do not contact" checked={form.doNotContact} onChange={(e) => set("doNotContact", e.target.checked)} className="size-4 rounded" />
                  ) : (
                    <span>Yes</span>
                  )}
                </Row>
              )}
            </>
          )}

          <Row label="Mobile">
            {editing ? (
              <input
                type="tel"
                value={form.phone}
                onChange={(e) => set("phone", e.target.value)}
                placeholder="+91…"
                className="w-full border rounded-md px-2 py-1 text-sm bg-background"
              />
            ) : (
              <span>{lead.phone ?? "—"}</span>
            )}
          </Row>

          <Row label="Email">
            {editing ? (
              <input
                type="email"
                value={form.email}
                onChange={(e) => set("email", e.target.value)}
                className="w-full border rounded-md px-2 py-1 text-sm bg-background"
              />
            ) : (
              <span>{lead.email ?? "—"}</span>
            )}
          </Row>

          <Row label="PAN">
            {editing ? (
              <input
                value={form.pan}
                onChange={(e) => set("pan", e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10))}
                placeholder="ABCDE1234F"
                maxLength={10}
                spellCheck={false}
                className="w-full border rounded-md px-2 py-1 text-sm bg-background font-mono tracking-wide"
              />
            ) : (
              <span className="font-mono tracking-wide">{lead.pan ?? "—"}</span>
            )}
          </Row>

          <Row label="City">
            {editing ? (
              <input
                value={form.city}
                onChange={(e) => set("city", e.target.value)}
                className="w-full border rounded-md px-2 py-1 text-sm bg-background"
              />
            ) : (
              <span>{lead.city ?? "—"}</span>
            )}
          </Row>

          <Row label="Lead score">
            {/* `leadScore` is the deterministic 0–100 scorecard and the number
                the page header shows. `score` beside it in the schema is a
                legacy free-text field the schema itself flags as "not reliably
                populated" — reading it here meant Details and the header
                printed two different numbers under the same label. */}
            <span className="font-medium tabular-nums">
              {lead.leadScore ?? 0}
              {lead.scoreBand && (
                <span className="ml-2 text-xs font-normal capitalize text-muted-foreground">{lead.scoreBand}</span>
              )}
              {!lead.scoredAt && (
                <span className="ml-2 text-xs font-normal text-muted-foreground">not scored yet</span>
              )}
            </span>
          </Row>

          <Row label="Intended amount">
            {editing ? (
              <input
                inputMode="decimal"
                value={form.intendedAmount}
                onChange={(e) => set("intendedAmount", e.target.value)}
                placeholder="500000"
                className="w-full border rounded-md px-2 py-1 text-sm bg-background tabular-nums"
              />
            ) : (
              <span className="tabular-nums">
                {lead.intendedAmount ? `₹${Number(lead.intendedAmount).toLocaleString("en-IN")}` : "—"}
              </span>
            )}
          </Row>

          <Row label="Next follow-up">
            {editing ? (
              <DateField
                value={form.nextFollowUpAt}
                onChange={(e) => set("nextFollowUpAt", e.target.value)}
                className="w-full border rounded-md px-2 py-1 text-sm bg-background"
              />
            ) : (
              <span>{lead.nextFollowUpAt ? fmt(lead.nextFollowUpAt) : "—"}</span>
            )}
          </Row>

          <Row label="Last follow-up">
            <span className="text-muted-foreground">
              {lead.lastFollowUpAt ? fmt(lead.lastFollowUpAt) : "—"}
            </span>
          </Row>

          {lead.stage === "lost" && (
            <Row label="Lost reason">
              {editing ? (
                <input
                  value={form.lostReason}
                  onChange={(e) => set("lostReason", e.target.value)}
                  className="w-full border rounded-md px-2 py-1 text-sm bg-background"
                />
              ) : (
                <span>{lead.lostReason ?? "—"}</span>
              )}
            </Row>
          )}
        </div>

        {/* ----------------- Source attribution ----------------- */}
        <div className="border rounded-lg bg-card p-5 space-y-3">
          <h3 className="font-semibold">Source attribution</h3>

          <Row label="Source">
            {editing ? (
              <select
                value={form.source}
                onChange={(e) => set("source", e.target.value)}
                className="w-full border rounded-md px-2 py-1 text-sm bg-background"
              >
                {SOURCES.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            ) : (
              <span>{leadSourceLabel(lead.source)}</span>
            )}
          </Row>

          <Row label={(editing ? form.source : lead.source) === "other" ? "Other source" : "Campaign"}>
            {editing ? (
              <input
                value={form.sourceCampaign}
                onChange={(e) => set("sourceCampaign", e.target.value)}
                placeholder="e.g. Diwali-2026"
                className="w-full border rounded-md px-2 py-1 text-sm bg-background"
              />
            ) : (
              <span>{lead.sourceCampaign ?? "—"}</span>
            )}
          </Row>

          {lead.utmParams && (
            <>
              <Row label="UTM source">
                <span className="text-muted-foreground">{(lead.utmParams as any).source ?? "—"}</span>
              </Row>
              <Row label="UTM campaign">
                <span className="text-muted-foreground">{(lead.utmParams as any).campaign ?? "—"}</span>
              </Row>
            </>
          )}
          {lead.referredByName && (
            <Row label="Referred by">
              <span>{lead.referredByName}</span>
            </Row>
          )}
        </div>
      </div>

      {/* ----------------- Follow-up notes + Internal notes ----------------- */}
      {/* Reading: every note on the lead, with "Add note" (RecordNotes).
          Editing: the two text fields, as before. */}
      {!editing ? (
        <RecordNotes subject={{ type: "lead", id: lead.id }} internalNote={lead.notes} />
      ) : (
      <div className="border rounded-lg bg-card p-5 space-y-3">
        <h3 className="font-semibold">Notes</h3>
        <div>
          <div className="text-xs text-muted-foreground mb-1">Follow-up notes (latest first)</div>
          {editing ? (
            <textarea
              value={form.followUpNotes}
              onChange={(e) => set("followUpNotes", e.target.value)}
              rows={5}
              className="w-full border rounded-md px-2 py-1 text-sm bg-background"
              placeholder="What did you discuss with this lead?"
            />
          ) : (
            <p className="text-sm whitespace-pre-wrap text-muted-foreground">
              {lead.followUpNotes || <em>No notes yet.</em>}
            </p>
          )}
        </div>
        <div>
          <div className="text-xs text-muted-foreground mb-1">Internal notes</div>
          {editing ? (
            <textarea
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
              rows={3}
              className="w-full border rounded-md px-2 py-1 text-sm bg-background"
            />
          ) : (
            <p className="text-sm whitespace-pre-wrap">{lead.notes || <em>No internal notes.</em>}</p>
          )}
        </div>
      </div>
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_1fr] gap-3 items-center py-1.5 border-b last:border-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

function toDateInput(d: any): string {
  try {
    return new Date(d).toISOString().slice(0, 10);
  } catch {
    return "";
  }
}

function fmt(d: any): string {
  return formatDate(new Date(d));
}
