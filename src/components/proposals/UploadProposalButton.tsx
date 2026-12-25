"use client";

/**
 * "Upload PDF" on the Proposals page (firm switch `proposalPdfUpload`): a
 * proposal made outside the CRM is attached to a client here, then sent from
 * its own page like any other.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { FileDrop } from "@/components/ui/FileDrop";
import { DateField } from "@/components/ui/DateField";
import { SelectField } from "@/components/ui/SelectField";
import { InvestorLookup } from "@/components/common/InvestorLookup";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { pdfProblem } from "@/lib/proposals/uploaded-pdf-core";

const TYPES = [
  { value: "mutual_fund", label: "Mutual Fund" },
  { value: "insurance", label: "Insurance" },
  { value: "pms", label: "PMS" },
  { value: "aif", label: "AIF" },
  { value: "mixed", label: "Mixed" },
  { value: "comprehensive", label: "Comprehensive" },
];

/** The validity a new proposal gets (proposals/new). */
function inThirtyDays(): string {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

export function UploadProposalButton() {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [client, setClient] = useState<{ id: string; name: string } | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [type, setType] = useState("mutual_fund");
  const [amount, setAmount] = useState("");
  const [validUntil, setValidUntil] = useState(inThirtyDays);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setClient(null);
    setFile(null);
    setTitle("");
    setType("mutual_fund");
    setAmount("");
    setValidUntil(inThirtyDays());
    setNote("");
    setError(null);
  }

  async function pick(f: File | undefined) {
    setError(null);
    if (!f) return setFile(null);
    // Same check as the server: the first bytes say what it is, then the size.
    const problem = pdfProblem(new Uint8Array(await f.arrayBuffer()));
    if (problem) {
      setFile(null);
      return setError(problem);
    }
    setFile(f);
    if (!title.trim()) setTitle(f.name.replace(/\.pdf$/i, "").slice(0, 200));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!client) return setError("Pick the client this proposal is for.");
    if (!file) return setError("Choose the proposal PDF.");
    if (title.trim().length < 2) return setError("Give the proposal a title.");
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("investorId", client.id);
      form.set("title", title.trim());
      form.set("type", type);
      form.set("totalInvestment", amount.replace(/[,\s₹]/g, ""));
      form.set("validUntil", validUntil);
      form.set("suitabilityNote", note.trim());
      const res = await fetch("/api/proposals/upload", { method: "POST", body: form });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return setError(j.error ?? `Upload failed (${res.status})`);
      toast.success("Proposal uploaded. Send it from this page.");
      setOpen(false);
      reset();
      router.push(`/dashboard/proposals/${j.id}`);
    } catch (err: any) {
      setError(err?.message ?? "Network error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="secondary" icon={<Upload className="size-4" />} onClick={() => setOpen(true)}>
        Upload PDF
      </Button>
      <Dialog open={open} onOpenChange={(o) => { if (!busy) { setOpen(o); if (!o) reset(); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Upload a proposal</DialogTitle>
            <DialogDescription>Attach a proposal PDF to a client. You can then email it to them.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="mt-4 space-y-3">
            <div>
              <div className="mb-1 text-xs font-semibold">Client</div>
              <InvestorLookup
                value={client?.id}
                displayName={client?.name}
                onSelect={(id, name) => { setClient({ id, name }); setError(null); }}
                onClear={() => setClient(null)}
              />
            </div>
            <FileDrop>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold">Proposal PDF (up to 8 MB)</span>
                <input type="file" accept="application/pdf,.pdf" className="input-base" onChange={(e) => pick(e.target.files?.[0])} />
              </label>
            </FileDrop>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold">Title</span>
              <input className="input-base" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <div className="mb-1 text-xs font-semibold">Type</div>
                <SelectField className="w-full" value={type} onChange={(e) => setType(e.target.value)} aria-label="Type">
                  {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </SelectField>
              </div>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold">Investment amount (₹, optional)</span>
                <input className="input-base" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </label>
            </div>
            <div>
              <div className="mb-1 text-xs font-semibold">Valid till</div>
              <DateField value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
            </div>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold">Why does this proposal suit the client?</span>
              <textarea className="input-base" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Needed before it can be sent. You can also add it then." />
            </label>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => { setOpen(false); reset(); }} disabled={busy}>Cancel</Button>
              <Button type="submit" variant="primary" loading={busy}>Upload</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
