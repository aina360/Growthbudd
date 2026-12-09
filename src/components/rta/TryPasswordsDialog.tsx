"use client";

/**
 * "Try these passwords on every refused file" (2026-12-02, Attitude Financial: 86 files refused after passwords
 * had been removed and re-typed over time).
 *
 * The person types every password they can think of — an old schedule's, a colleague's, one they removed —
 * one per line. The importer tries them, together with the saved and retired ones, on every file it refused;
 * each file that opens is queued for import by itself. A password that opens something can be kept for the
 * automatic imports. The result arrives as a notification: nothing here waits on 86 downloads.
 */
import { useEffect, useState } from "react";
import { Loader2, KeyRound, X, CheckCircle2 } from "lucide-react";

export function TryPasswordsDialog({ open, onClose, refused }: { open: boolean; onClose: () => void; refused: number }) {
  const [text, setText] = useState("");
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState<number | null>(null);

  useEffect(() => {
    if (open) { setText(""); setKeep(true); setBusy(false); setError(null); setStarted(null); }
  }, [open]);

  if (!open) return null;

  const passwords = [...new Set(text.split(/\r?\n/).map((p) => p.replace(/[\r\n]+/g, "")).filter((p) => p.trim()))];

  async function go() {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/rta-imports/try-passwords", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ passwords: passwords.slice(0, 30), keep }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) setError(j.error ?? `Could not start (HTTP ${r.status})`);
      else setStarted(j.tried ?? passwords.length);
    } catch (e: any) {
      setError(e?.message ?? "Network error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 animate-fade-in" onClick={onClose}>
      <div className="bg-card rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-4 border-b border-border flex items-start justify-between">
          <div>
            <h2 className="text-lg font-bold tracking-tight">Try passwords on refused files</h2>
            <p className="text-xs text-muted-foreground mt-0.5">{refused} file{refused === 1 ? "" : "s"} could not be opened.</p>
          </div>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground" aria-label="Close"><X className="size-5" /></button>
        </div>
        <div className="p-6 space-y-4">
          {started === null ? (
            <>
              <p className="text-sm text-muted-foreground">
                Type every password a registrar request might have used — an old schedule&apos;s, one you removed, one a colleague set — <b className="text-foreground">one per line</b>.
                The CRM tries them, together with the ones it holds (and the ones you removed earlier, which it keeps), on <b className="text-foreground">every</b> refused file.
                Each file that opens imports by itself.
              </p>
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={6}
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                placeholder={"One password per line"}
                className="w-full border rounded-lg px-3 py-2 text-sm bg-background font-mono"
                aria-label="Passwords to try"
              />
              <label className="flex items-start gap-2 text-xs text-muted-foreground cursor-pointer">
                <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} className="mt-0.5" />
                <span>Keep each password that opens a file, for the automatic imports — stored encrypted.</span>
              </label>
              {error && <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-3 py-2">{error}</div>}
              <p className="text-2xs text-muted-foreground">
                Passwords you removed <i>before</i> this update are gone: the CRM did not keep them. From now on a removed password is retired, not erased.
              </p>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={onClose} className="btn-secondary text-sm">Cancel</button>
                <button type="button" onClick={go} disabled={busy || passwords.length === 0} className="btn-primary text-sm disabled:opacity-50">
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />} Try {passwords.length || ""} password{passwords.length === 1 ? "" : "s"}
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div className="flex items-start gap-2 text-sm">
                <CheckCircle2 className="size-5 text-emerald-600 shrink-0" />
                <div>
                  <div className="font-medium">Started — {started} password{started === 1 ? "" : "s"} are being tried on every refused file.</div>
                  <div className="text-xs text-muted-foreground mt-1">
                    It runs in the background, ahead of the automatic imports. A file that opens turns into a normal import on this page; when the run finishes you get a notification saying how many opened. Nothing else to do.
                  </div>
                </div>
              </div>
              <div className="flex justify-end"><button type="button" onClick={onClose} className="btn-primary text-sm">Close</button></div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
