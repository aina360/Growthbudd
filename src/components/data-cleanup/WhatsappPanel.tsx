"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { StatGrid } from "@/components/dashboards/my/Shared";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { InfoTip } from "@/components/dashboards/my/InfoTip";
import { notify } from "@/components/ui/Toast";
import { formatDate } from "@/lib/format";

type Counts = { on: number; notOn: number; unknown: number; noNumber: number };
type NotOn = { id: string; name: string; number: string | null; at: string | null };

function Tiles({ title, c }: { title: string; c: Counts }) {
  const tiles = [
    { label: "On WhatsApp", n: c.on, tone: "text-success" },
    { label: "Not on WhatsApp", n: c.notOn, tone: c.notOn ? "text-destructive" : "" },
    { label: "Not known yet", n: c.unknown, tone: "" },
    { label: "No number", n: c.noNumber, tone: "" },
  ];
  return (
    <Card>
      <CardHeader title={title} />
      <CardBody>
        <StatGrid cols={4}>
          {tiles.map((t) => (
            <div key={t.label} className="dash-tile rounded-lg p-3">
              <div className="text-sm text-muted-foreground">{t.label}</div>
              <div className={`mt-1 text-2xl font-semibold tabular-nums ${t.n ? t.tone : "text-muted-foreground"}`}>{t.n.toLocaleString("en-IN")}</div>
            </div>
          ))}
        </StatGrid>
      </CardBody>
    </Card>
  );
}

function NotOnList({ title, rows, base }: { title: string; rows: NotOn[]; base: string }) {
  if (!rows.length) return null;
  return (
    <Card>
      <CardHeader title={title} subtitle="Call them for a WhatsApp number, or send by SMS / email." />
      <CardBody>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="text-left">Name</th>
                <th className="text-left">Number</th>
                <th className="text-left">Last tried</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link href={`${base}/${r.id}`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                  </td>
                  <td className="tabular-nums">{r.number ?? "—"}</td>
                  <td className="whitespace-nowrap">{r.at ? formatDate(new Date(r.at)) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardBody>
    </Card>
  );
}

export function WhatsappPanel({
  clients,
  leads,
  clientsNotOn,
  leadsNotOn,
}: {
  clients: Counts | null;
  leads: Counts | null;
  clientsNotOn: NotOn[];
  leadsNotOn: NotOn[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function checkNow() {
    setBusy(true);
    const res = await fetch("/api/data-cleanup/whatsapp", { method: "POST" });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return notify.error(j.error ?? "Could not check");
    notify.success(j.updated ? `${j.updated} updated` : "Already up to date");
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
          From your own WhatsApp messages
          <InfoTip label="How this is known">
            A delivered or read message, or a reply, means they are on WhatsApp. WhatsApp refusing a message to the number (error 131026) means they are
            not. Anyone never messaged is not known yet. Updated as messages are delivered and every night.
          </InfoTip>
        </p>
        <Button icon={<RefreshCw className="size-4" />} loading={busy} onClick={checkNow}>
          Check now
        </Button>
      </div>
      {clients && <Tiles title="Clients" c={clients} />}
      {leads && <Tiles title="Open leads" c={leads} />}
      <NotOnList title="Clients not on WhatsApp" rows={clientsNotOn} base="/dashboard/investors" />
      <NotOnList title="Leads not on WhatsApp" rows={leadsNotOn} base="/dashboard/leads" />
    </div>
  );
}
