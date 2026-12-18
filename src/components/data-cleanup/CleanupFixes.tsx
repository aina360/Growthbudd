"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, Mail, MapPin, Phone, RotateCcw, User } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { StatGrid } from "@/components/dashboards/my/Shared";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { notify } from "@/components/ui/Toast";
import { formatDate } from "@/lib/format";

type Field = "name" | "email" | "alt_email" | "phone" | "alt_phone" | "whatsapp_phone" | "city" | "state";
type Row = { subjectType: "investor" | "lead"; id: string; label: string; field: Field; before: string; after: string | null; why: string };
type Batch = { batchId: string; at: string; by: string | null; count: number; undone: number };

const FIELD_LABEL: Record<Field, string> = {
  name: "Name",
  email: "Email",
  alt_email: "Other email",
  phone: "Mobile",
  alt_phone: "Other phone",
  whatsapp_phone: "WhatsApp number",
  city: "City",
  state: "State",
};

const GROUPS = [
  { key: "email", label: "Emails", icon: Mail, fields: ["email", "alt_email"] },
  { key: "phone", label: "Mobile numbers", icon: Phone, fields: ["phone", "alt_phone", "whatsapp_phone"] },
  { key: "name", label: "Names", icon: User, fields: ["name"] },
  { key: "address", label: "City & state", icon: MapPin, fields: ["city", "state"] },
] as const;
type GroupKey = (typeof GROUPS)[number]["key"];

const PAGE = 100;
const keyOf = (r: Row) => `${r.subjectType}:${r.id}:${r.field}`;
const hrefOf = (r: Row) => (r.subjectType === "investor" ? `/dashboard/investors/${r.id}` : `/dashboard/leads/${r.id}`);

export function CleanupFixes({
  fixes,
  flags,
  scanned,
  batches,
}: {
  fixes: Row[];
  flags: Row[];
  scanned: { investors: number; leads: number };
  batches: Batch[];
}) {
  const router = useRouter();
  const [group, setGroup] = useState<GroupKey>(() => GROUPS.find((g) => fixes.some((f) => (g.fields as readonly string[]).includes(f.field)))?.key ?? "email");
  const [view, setView] = useState<"fixes" | "flags">("fixes");
  const [who, setWho] = useState<"all" | "investor" | "lead">("all");
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState(false);

  const inGroup = (r: Row, g: GroupKey) => (GROUPS.find((x) => x.key === g)!.fields as readonly string[]).includes(r.field);
  const counts = useMemo(() => {
    const c: Record<string, { fixes: number; flags: number }> = {};
    for (const g of GROUPS) c[g.key] = { fixes: fixes.filter((r) => inGroup(r, g.key)).length, flags: flags.filter((r) => inGroup(r, g.key)).length };
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixes, flags]);

  const rows = (view === "fixes" ? fixes : flags).filter((r) => inGroup(r, group) && (who === "all" || r.subjectType === who));
  const chosen = view === "fixes" ? rows.filter((r) => !unticked.has(keyOf(r))) : [];

  const toggle = (r: Row) =>
    setUnticked((s) => {
      const n = new Set(s);
      if (n.has(keyOf(r))) n.delete(keyOf(r));
      else n.add(keyOf(r));
      return n;
    });
  const allOn = rows.length > 0 && rows.every((r) => !unticked.has(keyOf(r)));
  const toggleAll = () =>
    setUnticked((s) => {
      const n = new Set(s);
      for (const r of rows) (allOn ? n.add(keyOf(r)) : n.delete(keyOf(r)));
      return n;
    });

  async function apply() {
    if (!chosen.length) return;
    const ok = await confirmDialog({
      title: `Apply ${chosen.length} fix${chosen.length === 1 ? "" : "es"}?`,
      message: "You can undo this batch below.",
      confirmLabel: "Apply",
    });
    if (!ok) return;
    setBusy(true);
    try {
      // Large books go in parts of 2,000 (each part is its own undoable batch).
      let applied = 0;
      let skipped = 0;
      for (let i = 0; i < chosen.length; i += 2000) {
        const part = chosen.slice(i, i + 2000);
        const res = await fetch("/api/data-cleanup/apply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: part.map((r) => ({ subjectType: r.subjectType, id: r.id, field: r.field })) }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(j.error ?? "Could not apply the fixes");
        applied += j.applied ?? 0;
        skipped += j.skipped ?? 0;
      }
      notify.success(`${applied} fixed${skipped ? ` · ${skipped} skipped (changed since)` : ""}`);
      setUnticked(new Set());
      router.refresh();
    } catch (e: any) {
      notify.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function undo(b: Batch) {
    const ok = await confirmDialog({
      title: `Undo ${b.count - b.undone} fix${b.count - b.undone === 1 ? "" : "es"}?`,
      message: "A field someone has changed since is left as it is.",
      confirmLabel: "Undo",
    });
    if (!ok) return;
    const res = await fetch("/api/data-cleanup/undo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ batchId: b.batchId }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return notify.error(j.error ?? "Could not undo");
    notify.success(`${j.restored} put back${j.kept ? ` · ${j.kept} kept (changed since)` : ""}`);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <StatGrid cols={4}>
        {GROUPS.map((g) => {
          const Icon = g.icon;
          const active = g.key === group;
          return (
            <button
              key={g.key}
              type="button"
              onClick={() => {
                setGroup(g.key);
                setShown(PAGE);
              }}
              aria-pressed={active}
              className={`dash-tile text-left rounded-lg p-3 transition ${active ? "ring-2 ring-primary" : "hover:bg-secondary"}`}
            >
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Icon className="size-4" /> {g.label}
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{counts[g.key].fixes}</div>
              <div className="text-xs text-muted-foreground">
                to fix{counts[g.key].flags ? ` · ${counts[g.key].flags} to check` : ""}
              </div>
            </button>
          );
        })}
      </StatGrid>

      <Card>
        <CardHeader
          title={GROUPS.find((g) => g.key === group)!.label}
          subtitle={`${scanned.investors.toLocaleString("en-IN")} clients and ${scanned.leads.toLocaleString("en-IN")} leads checked`}
          action={
            view === "fixes" && rows.length > 0 ? (
              <Button variant="primary" icon={<Check className="size-4" />} loading={busy} disabled={!chosen.length} onClick={apply}>
                Apply {chosen.length.toLocaleString("en-IN")}
              </Button>
            ) : null
          }
        />
        <CardBody>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="dash-seg" role="group" aria-label="Fixes or checks">
              <button type="button" aria-pressed={view === "fixes"} onClick={() => setView("fixes")}>
                Can fix ({counts[group].fixes})
              </button>
              <button type="button" aria-pressed={view === "flags"} onClick={() => setView("flags")}>
                Check by hand ({counts[group].flags})
              </button>
            </div>
            <div className="dash-seg" role="group" aria-label="Clients or leads">
              {(["all", "investor", "lead"] as const).map((w) => (
                <button key={w} type="button" aria-pressed={who === w} onClick={() => setWho(w)}>
                  {w === "all" ? "All" : w === "investor" ? "Clients" : "Leads"}
                </button>
              ))}
            </div>
          </div>

          {rows.length === 0 ? (
            <div className="dash-empty">{view === "fixes" ? "Nothing to fix here." : "Nothing to check here."}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    {view === "fixes" && (
                      <th className="relative w-10">
                        <input type="checkbox" checked={allOn} onChange={toggleAll} aria-label="Tick all" />
                      </th>
                    )}
                    <th className="text-left">Record</th>
                    <th className="text-left">Field</th>
                    <th className="text-left">On file</th>
                    {view === "fixes" && <th className="text-left">Becomes</th>}
                    <th className="text-left">Why</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, shown).map((r) => (
                    <tr key={keyOf(r)}>
                      {view === "fixes" && (
                        <td>
                          <input type="checkbox" checked={!unticked.has(keyOf(r))} onChange={() => toggle(r)} aria-label={`Fix ${r.label}`} />
                        </td>
                      )}
                      <td>
                        <Link href={hrefOf(r)} className="font-medium hover:underline">
                          {r.label}
                        </Link>
                        <span className="ml-2">
                          <Badge tone="neutral">{r.subjectType === "investor" ? "Client" : "Lead"}</Badge>
                        </span>
                      </td>
                      <td className="text-muted-foreground whitespace-nowrap">{FIELD_LABEL[r.field]}</td>
                      <td className={view === "fixes" ? "text-muted-foreground line-through decoration-muted-foreground/40" : ""}>
                        <span className="whitespace-pre">{r.before}</span>
                      </td>
                      {view === "fixes" && (
                        <td className="font-medium">
                          <span className="inline-flex items-center gap-1.5">
                            <ArrowRight className="size-3.5 text-muted-foreground" />
                            {r.after}
                          </span>
                        </td>
                      )}
                      <td className="text-muted-foreground">{r.why}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > shown && (
                <div className="mt-3 flex items-center gap-3 text-sm text-muted-foreground">
                  Showing {shown.toLocaleString("en-IN")} of {rows.length.toLocaleString("en-IN")}
                  <Button size="sm" variant="ghost" onClick={() => setShown((n) => n + PAGE * 5)}>
                    Show more
                  </Button>
                </div>
              )}
              {view === "fixes" && rows.length > shown && (
                <p className="mt-1 text-xs text-muted-foreground">Apply covers every ticked row, including those not shown.</p>
              )}
            </div>
          )}
        </CardBody>
      </Card>

      {batches.length > 0 && (
        <Card>
          <CardHeader title="Recent clean-ups" />
          <CardBody>
            <ul className="divide-y divide-border">
              {batches.map((b) => (
                <li key={b.batchId} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span>
                    {formatDate(new Date(b.at))} · {b.count} fix{b.count === 1 ? "" : "es"}
                    {b.by ? ` by ${b.by}` : ""}
                    {b.undone ? <span className="text-muted-foreground"> · {b.undone} undone</span> : null}
                  </span>
                  {b.undone < b.count && (
                    <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => undo(b)}>
                      Undo
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}
    </div>
  );
}
