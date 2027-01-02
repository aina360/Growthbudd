"use client";

/** Settings → Integrations → a daily message to Microsoft Teams: MF business (flag `dailyBusinessMessage`), birthdays (`dailyBirthdayMessage`) or meetings (`dailyMeetingsMessage`). */
import { useCallback, useEffect, useState } from "react";
import { Cake, CalendarDays, MessageSquareText } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { Field } from "@/components/ui/Field";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { TimeField } from "@/components/ui/TimeField";
import { useToast } from "@/components/ui/Toast";

type Status = { enabled: boolean; configured?: boolean; via?: string | null; sendAt?: string; failed?: string | null; preview?: string };

const TITLE = "Daily message";
const CARDS = {
  business: { api: "/api/integrations/daily-business-message", title: "Daily MF summary to Teams", icon: MessageSquareText, sendAt: "18:30" },
  birthday: { api: "/api/integrations/daily-business-message?kind=birthday", title: "Daily birthday list to Teams", icon: Cake, sendAt: "09:00" },
  meetings: { api: "/api/integrations/daily-business-message?kind=meetings", title: "Tomorrow's meetings to Teams", icon: CalendarDays, sendAt: "21:00" },
};

export function DailyBusinessMessageCard({ kind = "business" }: { kind?: keyof typeof CARDS }) {
  const { api, title, icon: Icon, sendAt: defaultSendAt } = CARDS[kind];
  const toast = useToast();
  const [st, setSt] = useState<Status | null>(null);
  const [edit, setEdit] = useState(false);
  const [url, setUrl] = useState("");
  const [sendAt, setSendAt] = useState(defaultSendAt);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(api).catch(() => null);
    if (!r?.ok) return;
    const s = (await r.json()) as Status;
    setSt(s);
    if (s.sendAt) setSendAt(s.sendAt);
  }, [api]);
  useEffect(() => { void load(); }, [load]);

  async function send(action: string, body: Record<string, unknown> = {}): Promise<boolean> {
    setBusy(action);
    try {
      const r = await fetch(api, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, ...body }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) toast.error(j.error ?? "That did not work.", TITLE);
      return r.ok;
    } catch {
      toast.error("No answer from the server. Try again.", TITLE);
      return false;
    } finally {
      setBusy(null);
    }
  }

  if (!st?.enabled) return null;
  const form = edit || !st.configured;

  return (
    <div className="card-surface p-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><Icon className="size-5" /> {title}</h3>
        <Badge raw tone={st.failed ? "danger" : st.configured ? "success" : "neutral"}>
          {st.failed ? "Not sent today" : st.configured ? `Every day, ${st.sendAt}` : "Not set up"}
        </Badge>
      </div>

      {st.failed && <p role="alert" className="text-xs text-destructive">{st.failed}. Check the address, then press Send now.</p>}

      {!form && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" loading={busy === "send"} onClick={async () => {
            if (!(await confirmDialog({ title: "Send today's message now?", message: `It goes to ${st.via}.`, confirmLabel: "Send now" }))) return;
            if (await send("send")) { toast.success("Check the Teams chat.", "Sent"); await load(); }
          }}>Send now</Button>
          <Button size="sm" variant="ghost" onClick={() => setEdit(true)}>Edit</Button>
          <Button size="sm" variant="ghost" loading={busy === "remove"} onClick={async () => {
            if (!(await confirmDialog({ title: "Stop the daily message?", message: "The saved address is removed.", confirmLabel: "Stop", tone: "danger" }))) return;
            if (await send("remove")) await load();
          }}>Stop</Button>
          <span className="text-xs text-muted-foreground">Goes to {st.via}</span>
        </div>
      )}

      {form && (
        <form className="space-y-3" onSubmit={async (e) => {
          e.preventDefault();
          if (await send("save", { sendAt, ...(url.trim() ? { url: url.trim() } : {}) })) {
            setEdit(false); setUrl(""); await load(); toast.success("Press Send now to try it.", "Saved");
          }
        }}>
          <Field label="Webhook address" required={!st.configured}
            hint={st.configured ? "Leave empty to keep the saved address." : "From Teams: Workflows → Send webhook alerts to a chat. Or the Production URL of an n8n Webhook step."}>
            {(id, describedBy) => <PasswordInput id={id} aria-describedby={describedBy} required={!st.configured} className="input-base" value={url} onChange={(e) => setUrl(e.target.value)} />}
          </Field>
          <Field label="Send at (India time)" required>
            {() => <TimeField value={sendAt} onChange={setSendAt} />}
          </Field>
          <div className="flex gap-2">
            <Button type="submit" variant="primary" size="sm" loading={busy === "save"}>Save</Button>
            {st.configured && <Button size="sm" variant="ghost" onClick={() => setEdit(false)}>Cancel</Button>}
          </div>
        </form>
      )}

      {st.preview && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">Today&apos;s message so far</summary>
          <pre className="mt-2 whitespace-pre-wrap rounded-md bg-secondary p-3 font-sans">{st.preview}</pre>
        </details>
      )}
    </div>
  );
}
