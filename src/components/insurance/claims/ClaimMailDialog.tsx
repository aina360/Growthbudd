"use client";

/** The intimation to the insurer, the claim form or a query to the client: read it, change it, send it. */

import { useEffect, useState } from "react";
import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { buttonClass } from "@/components/ui/button-class";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { notify } from "@/components/ui/Toast";
import type { MailKind } from "@/lib/insurance/claim-process/core";
import { type View, whatsappLink } from "./shared";

const TITLE: Record<MailKind, string> = { intimation: "Mail the insurer", form: "Mail the claim form", query: "Tell the client" };
type Draft = { to: string; subject: string; body: string; phone: string; formName: string | null };

export function ClaimMailDialog({ claimId, kind, queryId, onSent, onTold, onClose }: {
  claimId: string; kind: MailKind; queryId?: string; onSent: (v: View) => void; onTold: (queryId: string) => void; onClose: () => void;
}) {
  const url = `/api/insurance-claims/${claimId}/process/mail`;
  const [m, setM] = useState<Draft | null>(null), [attachForm, setAttachForm] = useState(true), [sending, setSending] = useState(false);
  useEffect(() => {
    let off = false;
    void (async () => {
      const r = await fetch(`${url}?${new URLSearchParams({ kind, ...(queryId ? { query: queryId } : {}) })}`).catch(() => null);
      const j = await r?.json().catch(() => null);
      if (off) return;
      if (r?.ok && j) setM(j); else { notify.error(j?.error ?? "Could not write the mail"); onClose(); }
    })();
    return () => { off = true; };
    // Written once, when the window opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, kind, queryId]);

  async function send() {
    if (!m) return;
    setSending(true);
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, queryId, to: m.to, subject: m.subject, body: m.body, attachForm: attachForm && !!m.formName }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return void notify.error(j.error ?? "The mail did not go");
      onSent(j.view);
      if (j.failed) notify.error(`Sent to ${j.sent.join(", ")}. The others did not go: ${j.failed}`); else notify.success(`Sent to ${j.sent.join(", ")}`);
      onClose();
    } catch {
      notify.error("Could not reach the server");
    } finally {
      setSending(false);
    }
  }
  const blanks = m ? /_{5,}/.test(`${m.subject}\n${m.body}`) : false, wa = m && kind !== "intimation" ? whatsappLink(m.phone, m.body) : null;

  return (
    <Dialog open onOpenChange={(v) => !v && !sending && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>{TITLE[kind]}</DialogTitle></DialogHeader>
        {!m ? <p className="py-8 text-center text-sm text-muted-foreground">Writing the mail…</p> : (
          <div className="mt-4 space-y-4">
            <Field label="To" required hint={kind === "intimation" && !m.to ? "Save the insurer's claims email on the Claim guide page to fill this by itself." : undefined}>
              {(id, d) => <input id={id} aria-describedby={d} className="input-base" value={m.to} onChange={(e) => setM({ ...m, to: e.target.value })} />}
            </Field>
            <Field label="Subject" required>{(id, d) => <input id={id} aria-describedby={d} className="input-base" value={m.subject} onChange={(e) => setM({ ...m, subject: e.target.value })} />}</Field>
            <Field label="Message" required error={blanks ? "Fill the blanks (_____) before sending." : null}>
              {(id, d, bad) => <textarea id={id} aria-describedby={d} aria-invalid={bad} rows={14} className="input-base" value={m.body} onChange={(e) => setM({ ...m, body: e.target.value })} />}
            </Field>
            {m.formName && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={attachForm} onChange={(e) => setAttachForm(e.target.checked)} />Attach {m.formName}</label>}
          </div>
        )}
        <DialogFooter>
          {wa && <a href={wa} target="_blank" rel="noreferrer" className={buttonClass("secondary", "md", "mr-auto")} onClick={() => { if (kind === "query" && queryId) onTold(queryId); onClose(); }}><MessageCircle className="size-4" aria-hidden />WhatsApp instead</a>}
          <Button disabled={sending} onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={sending} disabled={!m || blanks || !m.to.trim()} onClick={send}>Send</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
