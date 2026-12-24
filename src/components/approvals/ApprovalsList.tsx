"use client";

/**
 * The Approvals page: one list of everything waiting for the viewer, with
 * Approve / Reject on each row. Deciding calls the record's own route
 * (lib/approvals/kinds.ts); a decided row leaves at once and the page's count
 * follows with the refresh.
 *
 * Rows, not a table: a reason has to be readable in full before it is decided,
 * and on a phone the buttons must not sit off the right edge.
 */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { confirmDialog, promptDialog } from "@/components/ui/ConfirmProvider";
import { notify } from "@/components/ui/Toast";
import { InlineEmpty } from "@/components/common/EmptyState";
import { formatDate, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  APPROVAL_KINDS, REJECT_REASON, approvalKey, decideRequest, type ApprovalItem, type ApprovalKind, type Decision,
} from "@/lib/approvals/kinds";

const LABEL = Object.fromEntries(APPROVAL_KINDS.map((k) => [k.key, k.label])) as Record<ApprovalKind, string>;

export function ApprovalsList({ items }: { items: ApprovalItem[] }) {
  const router = useRouter();
  const [decided, setDecided] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<Record<string, Decision | undefined>>({});
  const [picked, setPicked] = useState<ApprovalKind | null>(null);

  const waiting = items.filter((i) => !decided.has(approvalKey(i)));
  const chips = APPROVAL_KINDS
    .map((k) => ({ ...k, count: waiting.filter((i) => i.kind === k.key).length }))
    .filter((k) => k.count > 0);
  // Deciding the last one of a kind takes its chip away, so fall back to all.
  const kind = chips.some((c) => c.key === picked) ? picked : null;
  const shown = kind ? waiting.filter((i) => i.kind === kind) : waiting;

  /** The reason, "" for none, or null when the person backed out. */
  async function askReject(item: ApprovalItem): Promise<string | null> {
    const { ask, maxLength } = REJECT_REASON[item.kind];
    const title = `Reject “${item.title}”?`;
    if (ask === "none") return (await confirmDialog({ title, confirmLabel: "Reject", tone: "danger" })) ? "" : null;
    return promptDialog({ title, label: "Reason", confirmLabel: "Reject", multiline: true, optional: ask === "optional", maxLength });
  }

  async function decide(item: ApprovalItem, decision: Decision) {
    const key = approvalKey(item);
    if (busy[key]) return;
    let reason: string | undefined;
    if (decision === "reject") {
      const why = await askReject(item);
      if (why === null) return;
      reason = why;
    }
    setBusy((b) => ({ ...b, [key]: decision }));
    try {
      const { url, method, body } = decideRequest(item, decision, reason);
      const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        notify.error(j.error ?? "Could not save your decision.");
      } else {
        setDecided((d) => new Set(d).add(key));
        notify.success(decision === "approve" ? "Approved." : "Rejected.");
      }
      // Also after a refusal: someone else may have decided it meanwhile.
      router.refresh();
    } catch {
      notify.error("Could not reach the server. Try again.");
    } finally {
      setBusy((b) => ({ ...b, [key]: undefined }));
    }
  }

  if (!waiting.length) return <InlineEmpty message="Nothing is waiting for your approval." />;

  return (
    <div className="space-y-4">
      <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
        {[{ key: null, plural: "All", count: waiting.length }, ...chips].map((c) => (
          <button
            key={c.key ?? "all"}
            type="button"
            aria-pressed={kind === c.key}
            onClick={() => setPicked(c.key)}
            className={cn(
              "inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium",
              kind === c.key ? "border-primary bg-primary/10 text-primary" : "border-border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            {c.plural} <span className="tabular-nums">{c.count}</span>
          </button>
        ))}
      </div>

      <Card>
        <ul className="divide-y divide-border">
          {shown.map((item) => {
            const key = approvalKey(item);
            const doing = busy[key];
            return (
              <li key={key} className="flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3">
                <div className="min-w-0 basis-64 grow space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {item.href ? (
                      <Link href={item.href} className="break-words text-sm font-medium hover:underline">{item.title}</Link>
                    ) : (
                      <span className="break-words text-sm font-medium">{item.title}</span>
                    )}
                    <Badge>{LABEL[item.kind]}</Badge>
                  </div>
                  {item.facts.length > 0 && <div className="break-words text-xs text-foreground">{item.facts.join(" · ")}</div>}
                  <div className="text-xs text-muted-foreground">
                    {item.who ? `${item.who} · ` : ""}
                    <time dateTime={item.at} title={formatDate(item.at, "dateTime")} suppressHydrationWarning>{formatRelative(item.at)}</time>
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" loading={doing === "approve"} disabled={!!doing} aria-label={`Approve ${item.title}`} onClick={() => decide(item, "approve")}>Approve</Button>
                  <Button size="sm" variant="ghost" loading={doing === "reject"} disabled={!!doing} aria-label={`Reject ${item.title}`} onClick={() => decide(item, "reject")}>Reject</Button>
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
