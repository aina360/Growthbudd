"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { GitMerge, RotateCcw, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { StatGrid } from "@/components/dashboards/my/Shared";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { notify } from "@/components/ui/Toast";
import { formatDate, humanise } from "@/lib/format";
import type { RecentLeadMerge } from "@/lib/data-cleanup/lead-duplicates";

type Member = { id: string; name: string; phone: string | null; email: string | null; pan: string | null; stage: string; owner: string | null; createdAt: string; converted: boolean };
type Group = { key: string; reason: string; members: Member[] };
type IsClient = { leadId: string; leadName: string; stage: string; clientId: string; clientName: string; match: string };

function GroupCard({ g }: { g: Group }) {
  const router = useRouter();
  const [keep, setKeep] = useState(g.members[0].id);
  const [busy, setBusy] = useState<"merge" | "ignore" | null>(null);
  const others = g.members.filter((m) => m.id !== keep);
  const blocked = others.find((m) => m.converted);

  async function merge() {
    const kept = g.members.find((m) => m.id === keep)!;
    const ok = await confirmDialog({
      title: `Merge into ${kept.name}?`,
      message: `${others.length} lead${others.length === 1 ? "" : "s"} will be removed. Their tasks, meetings and messages move to ${kept.name}.`,
      confirmLabel: "Merge",
      tone: "danger",
    });
    if (!ok) return;
    setBusy("merge");
    const res = await fetch("/api/data-cleanup/leads/merge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keepId: keep, mergeIds: others.map((m) => m.id) }),
    });
    const j = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return notify.error(j.error ?? "Could not merge");
    notify.success(`Merged · ${j.moved} linked record${j.moved === 1 ? "" : "s"} moved. You can undo it below for 30 days.`);
    router.refresh();
  }

  async function ignore() {
    setBusy("ignore");
    const res = await fetch("/api/data-cleanup/leads/ignore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: g.members.map((m) => m.id) }),
    });
    const j = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return notify.error(j.error ?? "Could not save");
    router.refresh();
  }

  return (
    <Card>
      <CardHeader
        title={g.members[0].name}
        subtitle={g.reason}
        action={
          <>
            <Button size="sm" variant="ghost" loading={busy === "ignore"} onClick={ignore}>
              Not duplicates
            </Button>
            <Button size="sm" variant="primary" icon={<GitMerge className="size-4" />} loading={busy === "merge"} disabled={!!blocked} onClick={merge} title={blocked ? `${blocked.name} is already a client — keep that one` : undefined}>
              Merge
            </Button>
          </>
        }
      />
      <CardBody>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="text-left w-16">Keep</th>
                <th className="text-left">Lead</th>
                <th className="text-left">Mobile</th>
                <th className="text-left">Email</th>
                <th className="text-left">Stage</th>
                <th className="text-left">Owner</th>
                <th className="text-left">Added</th>
              </tr>
            </thead>
            <tbody>
              {g.members.map((m) => (
                <tr key={m.id}>
                  <td>
                    <input type="radio" name={`keep-${g.key}`} checked={keep === m.id} onChange={() => setKeep(m.id)} aria-label={`Keep ${m.name}`} />
                  </td>
                  <td>
                    <Link href={`/dashboard/leads/${m.id}`} className="font-medium hover:underline">
                      {m.name}
                    </Link>
                    {m.converted && (
                      <span className="ml-2">
                        <Badge tone="success">Client</Badge>
                      </span>
                    )}
                  </td>
                  <td className="tabular-nums">{m.phone ?? "—"}</td>
                  <td>{m.email ?? "—"}</td>
                  <td>{humanise(m.stage)}</td>
                  <td>{m.owner ?? "—"}</td>
                  <td className="whitespace-nowrap">{formatDate(new Date(m.createdAt))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardBody>
    </Card>
  );
}

function RecentMerges({ merges }: { merges: RecentLeadMerge[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  async function undo(m: RecentLeadMerge) {
    const ok = await confirmDialog({
      title: `Undo this merge?`,
      message: `${m.mergedNames.join(", ")} come${m.mergedNames.length === 1 ? "s" : ""} back as separate lead${m.mergedNames.length === 1 ? "" : "s"}, with their own tasks and history. Details filled into ${m.keptName} are removed again.`,
      confirmLabel: "Undo merge",
    });
    if (!ok) return;
    setBusy(m.id);
    const res = await fetch("/api/data-cleanup/leads/unmerge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mergeId: m.id }),
    });
    const j = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return notify.error(j.error ?? "Could not undo the merge");
    notify.success("Merge undone");
    router.refresh();
  }
  return (
    <Card>
      <CardHeader title="Merged in the last 30 days" icon={<RotateCcw className="size-4" />} />
      <CardBody>
        <ul className="divide-y divide-border">
          {merges.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
              <span>
                <span className="font-medium">{m.mergedNames.join(", ")}</span>
                <span className="text-muted-foreground"> → </span>
                <Link href={`/dashboard/leads/${m.keptId}`} className="font-medium hover:underline">{m.keptName}</Link>
                <span className="text-muted-foreground">
                  {" · "}{formatDate(new Date(m.createdAt))}{m.byName ? ` by ${m.byName}` : ""}
                </span>
              </span>
              {m.reversible ? (
                <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} disabled={busy === m.id} onClick={() => undo(m)}>
                  {busy === m.id ? "Undoing…" : "Undo"}
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">Cannot be undone automatically</span>
              )}
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

export function LeadDuplicates({ groups, alreadyClients, clientDupes, recentMerges }: { groups: Group[]; alreadyClients: IsClient[]; clientDupes: number; recentMerges: RecentLeadMerge[] }) {
  return (
    <div className="space-y-4">
      <StatGrid cols={3}>
        <div className="dash-tile rounded-lg p-3">
          <div className="text-sm text-muted-foreground">Duplicate leads</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{groups.length}</div>
        </div>
        <div className="dash-tile rounded-lg p-3">
          <div className="text-sm text-muted-foreground">Leads already clients</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{alreadyClients.length}</div>
        </div>
        <Link href="/dashboard/merge-clients" className="dash-tile rounded-lg p-3 hover:bg-secondary">
          <div className="text-sm text-muted-foreground">Duplicate clients</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{clientDupes}</div>
          <div className="text-xs text-primary">Open Merge Clients →</div>
        </Link>
      </StatGrid>

      {groups.length === 0 ? <div className="dash-empty">No duplicate leads.</div> : groups.map((g) => <GroupCard key={g.key} g={g} />)}

      {alreadyClients.length > 0 && (
        <Card>
          <CardHeader title="Leads that are already clients" icon={<UserCheck className="size-4" />} subtitle="Record what they want as an opportunity on the client." />
          <CardBody>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className="text-left">Lead</th>
                    <th className="text-left">Stage</th>
                    <th className="text-left">Client</th>
                    <th className="text-left">Match</th>
                  </tr>
                </thead>
                <tbody>
                  {alreadyClients.map((r) => (
                    <tr key={r.leadId}>
                      <td>
                        <Link href={`/dashboard/leads/${r.leadId}`} className="font-medium hover:underline">
                          {r.leadName}
                        </Link>
                      </td>
                      <td>{humanise(r.stage)}</td>
                      <td>
                        <Link href={`/dashboard/investors/${r.clientId}`} className="hover:underline">
                          {r.clientName}
                        </Link>
                      </td>
                      <td className="text-muted-foreground">{r.match}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>
      )}

      {recentMerges.length > 0 && <RecentMerges merges={recentMerges} />}
    </div>
  );
}
