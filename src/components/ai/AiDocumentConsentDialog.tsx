"use client";

/**
 * "AI Document Processing" — asked before an uploaded document is sent to the AI
 * provider (NDA v3.1 clause 4.7). The words live in lib/ai/document-consent.ts.
 * Confirm & Process stays disabled until the box is ticked; Cancel sends nothing.
 */

import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { AI_DOC_CONSENT } from "@/lib/ai/document-consent";

export function AiDocumentConsentDialog({
  open,
  fileName,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  fileName?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [ticked, setTicked] = useState(false);
  useEffect(() => {
    if (open) setTicked(false);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <DialogContent role="alertdialog" className="max-w-md" showClose={false}>
        <div className="flex items-start gap-3">
          <div className="size-10 rounded-lg grid place-items-center shrink-0 bg-warning/10 text-amber-700">
            <ShieldAlert className="size-5" />
          </div>
          <DialogHeader className="min-w-0 pr-0">
            <DialogTitle className="text-base">{AI_DOC_CONSENT.title}</DialogTitle>
            <DialogDescription className="leading-relaxed">{AI_DOC_CONSENT.message}</DialogDescription>
            <p className="text-sm font-medium text-foreground pt-1">{AI_DOC_CONSENT.aadhaarNote}</p>
            {fileName && <div className="text-xs text-muted-foreground break-all pt-1">File: {fileName}</div>}
          </DialogHeader>
        </div>
        <label className="mt-4 flex items-start gap-2 text-sm cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={ticked}
            onChange={(e) => setTicked(e.target.checked)}
          />
          <span>{AI_DOC_CONSENT.checkbox}</span>
        </label>
        <DialogFooter>
          <button type="button" onClick={onCancel} className="btn-secondary text-sm">
            {AI_DOC_CONSENT.cancel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={!ticked}
            className="text-sm rounded-lg px-3.5 py-2 font-medium bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50"
          >
            {AI_DOC_CONSENT.confirm}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
