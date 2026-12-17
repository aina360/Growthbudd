"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardBody } from "@/components/ui/Card";
import { buttonClass } from "@/components/ui/button-class";
import { useToast } from "@/components/ui/Toast";

export function ClientLoginSettings({ enabled, link }: { enabled: boolean; link: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function toggle() {
    setBusy(true);
    const res = await fetch("/api/settings/client-login", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: !enabled }) });
    setBusy(false);
    if (!res.ok) { toast.error("Could not save", "Please try again."); return; }
    toast.success(enabled ? "Client login switched off" : "Client login switched on");
    router.refresh();
  }

  return (
    <Card>
      <CardBody className="pt-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-semibold">{enabled ? "On" : "Off"}</div>
            <p className="text-sm text-muted-foreground">
              {enabled
                ? "Clients sign in with a code sent to the mobile or email on their record, and see their own investments, goals, reports and requests."
                : "Switch it on to let clients see their investments, goals and reports. Nobody can sign in until you do."}
            </p>
          </div>
          <button type="button" className={buttonClass(enabled ? "secondary" : "primary", "md")} disabled={busy} onClick={toggle}>
            {busy ? "Saving…" : enabled ? "Switch off" : "Switch on"}
          </button>
        </div>
        {enabled && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-secondary/70 px-3 py-2">
            <code className="text-xs break-all flex-1">{link}</code>
            <button
              type="button" className={buttonClass("secondary", "sm")}
              onClick={async () => { await navigator.clipboard.writeText(link); toast.success("Link copied", "Put it on your website or send it to clients."); }}
            >
              Copy link
            </button>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
