"use client";

/**
 * Who came. One row a person: attended / absent, the score and the certificate
 * number. Saving completes a planned training. Read-only for someone who only
 * attends it, or before the day of the training.
 */

import { useState, useTransition, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { useToast } from "@/components/ui/Toast";
import { ATTENDANCE, attendanceLabel, attendanceTone, type Attendance } from "@/lib/trainings/entry";
import type { AttendeeRow } from "@/lib/trainings/service";

type Draft = { attendance: Attendance; score: string; certificateNo: string; remarks: string };

const draftOf = (p: AttendeeRow): Draft => ({
  attendance: p.attendance, score: p.score === null ? "" : String(p.score), certificateNo: p.certificateNo ?? "", remarks: p.remarks ?? "",
});

export function AttendanceCard({ trainingId, people, canMark, linkPeople }: {
  trainingId: string; people: AttendeeRow[]; canMark: boolean; linkPeople: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => Object.fromEntries(people.map((p) => [p.userId, draftOf(p)])));
  const [saving, setSaving] = useState(false);
  // Busy until the page shows what was saved, so nothing is saved twice.
  const [refreshing, startRefresh] = useTransition();

  const draft = (p: AttendeeRow) => drafts[p.userId] ?? draftOf(p);
  const set = (id: string, base: Draft, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [id]: { ...base, ...d[id], ...patch } }));
  const dirty = people.some((p) => JSON.stringify(draft(p)) !== JSON.stringify(draftOf(p)));

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/trainings/${trainingId}/attendance`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rows: people.map((p) => ({ userId: p.userId, ...draft(p) })) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not save the attendance.");
      toast.success("Attendance saved.");
      startRefresh(() => router.refresh());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the attendance.");
    } finally {
      setSaving(false);
    }
  };

  const field = (p: AttendeeRow, key: "score" | "certificateNo" | "remarks", label: string, width: string) => {
    const d = draft(p);
    const off = key !== "remarks" && d.attendance !== "attended";
    return (
      <input
        value={off ? "" : d[key]}
        disabled={off}
        onChange={(e) => set(p.userId, d, { [key]: e.target.value })}
        inputMode={key === "score" ? "decimal" : undefined}
        maxLength={key === "score" ? 6 : key === "certificateNo" ? 100 : 500}
        aria-label={`${label} for ${p.name}`}
        className={`input-base h-9 ${width}`}
      />
    );
  };

  const mark = (p: AttendeeRow) => {
    if (!canMark) return p.attendance === "invited" ? null : <Badge raw tone={attendanceTone(p.attendance)}>{attendanceLabel(p.attendance)}</Badge>;
    const d = draft(p);
    return (
      <div role="group" aria-label={`Attendance of ${p.name}`} className="inline-flex rounded-lg border border-border p-0.5">
        {ATTENDANCE.filter((a) => a.value !== "invited").map((a) => (
          <button
            key={a.value}
            type="button"
            aria-pressed={d.attendance === a.value}
            // A second click clears it, for a mark made by mistake.
            onClick={() => set(p.userId, d, { attendance: d.attendance === a.value ? "invited" : a.value })}
            className={`rounded-md px-2.5 py-1 text-xs font-medium ${d.attendance === a.value
              ? a.value === "attended" ? "bg-success/15 text-success" : "bg-destructive/10 text-destructive"
              : "text-muted-foreground hover:bg-secondary"}`}
          >
            {a.label}
          </button>
        ))}
      </div>
    );
  };

  const columns: Column<AttendeeRow>[] = [
    {
      key: "name", header: "Name",
      cell: (p) => (
        <div className="min-w-0 whitespace-normal">
          {linkPeople ? <Link href={`/dashboard/trainings?person=${p.userId}`} className="font-medium hover:underline">{p.name}</Link> : <span className="font-medium">{p.name}</span>}
          {p.branch && <div className="text-xs text-muted-foreground">{p.branch}</div>}
          <div className="mt-1.5 sm:hidden">{mark(p)}</div>
        </div>
      ),
    },
    { key: "attendance", header: "Attendance", hideWhenEmpty: true, hideOnMobile: true, cell: mark },
    { key: "score", header: "Score (%)", hideWhenEmpty: true, cell: (p) => (canMark ? field(p, "score", "Score", "w-20") : p.score) },
    { key: "certificateNo", header: "Certificate no", hideWhenEmpty: true, cell: (p) => (canMark ? field(p, "certificateNo", "Certificate number", "w-36") : p.certificateNo) },
    { key: "remarks", header: "Remarks", hideWhenEmpty: true, cell: (p) => (canMark ? field(p, "remarks", "Remarks", "w-44") : p.remarks) },
  ];

  const present = people.filter((p) => draft(p).attendance === "attended").length;

  return (
    <Card>
      <CardHeader
        title={canMark ? `Attendance (${present} of ${people.length})` : linkPeople ? `People (${people.length})` : "My result"}
        action={canMark && people.some((p) => draft(p).attendance === "invited") && (
          <Button
            type="button" variant="secondary" size="sm"
            onClick={() => setDrafts((all) => Object.fromEntries(people.map((p) => {
              const d = all[p.userId] ?? draftOf(p);
              return [p.userId, d.attendance === "invited" ? { ...d, attendance: "attended" as const } : d];
            })))}
          >
            Mark the rest attended
          </Button>
        )}
      />
      <div className="px-4 pb-4 sm:px-5">
        {/* Everyone in view: a name below an inner scroll is a name nobody marks. */}
        <div style={{ "--table-scroll-h": "none" } as CSSProperties}>
          <DataTable rows={people} columns={columns} rowKey={(p) => p.userId} caption="People on this training" />
        </div>
        {canMark && (
          <div className="flex justify-end pt-3">
            <Button type="button" variant="primary" onClick={save} loading={saving || refreshing} disabled={!dirty}>Save attendance</Button>
          </div>
        )}
      </div>
    </Card>
  );
}
