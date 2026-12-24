"use client";

/**
 * The Notes card on a lead or a client: write a note, and read every note
 * logged about the person — from this box, "Log call / visit", check-ins and
 * the mobile call sync — newest first, with who wrote it and when.
 *
 * Reads GET /api/{leads|investors}/[id]/notes (lib/notes/record-notes.ts).
 * Writes a lead note through POST /api/leads/[id]/notes (it also refreshes the
 * lead's last contact) and a client note through POST /api/activities as kind
 * "note", the route "Log call / visit" uses.
 *
 * A note the server marks `edit` (written by the viewer, or seen by a
 * firm-wide manager) has a pencil: PATCH /api/activities/[id], or for a lead's
 * older text-log entry PATCH /api/leads/[id]/notes.
 */

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, StickyNote } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { InlineEmpty } from "@/components/common/EmptyState";
import { buttonClass } from "@/components/ui/button-class";
import { notify } from "@/components/ui/Toast";
import { CLIENT_REVIEWS_FLAG, REVIEW_DEPARTMENTS, reviewDepartmentOf, reviewSubject } from "@/lib/notes/client-reviews";
import { formatDate } from "@/lib/format";

type Note = {
  id: string; kind: string; at: string; title: string; body?: string | null; meta?: string | null;
  edit?: { activityId?: string; blockAt?: string; text: string };
  edited?: { at: string; by: string | null };
};

const MAX = 4000;

/** Stays the same across a reload, unlike a text-log entry's position. */
const editKey = (edit: NonNullable<Note["edit"]>) => edit.activityId ?? `block:${edit.blockAt}`;

export function RecordNotes({
  subject,
  internalNote,
  bare = false,
  focus = false,
}: {
  subject: { type: "lead" | "investor"; id: string };
  /** The record's single "Internal notes" field, shown under the log when set. */
  internalNote?: string | null;
  /** Without the card around it — inside the lists' side panel. */
  bare?: boolean;
  /** Start in the box, ready to type. */
  focus?: boolean;
}) {
  const router = useRouter();
  const base = subject.type === "lead" ? `/api/leads/${subject.id}` : `/api/investors/${subject.id}`;
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);
  /** The note being rewritten; `was` is the text it was opened with. */
  const [editing, setEditing] = useState<{ key: string; activityId?: string; blockAt?: string; was: string; text: string } | null>(null);
  const [updating, setUpdating] = useState(false);
  // clientReviews: a note can be a portfolio review for a department.
  const [reviewsOn, setReviewsOn] = useState(false);
  const [asReview, setAsReview] = useState(false);
  const [department, setDepartment] = useState<string>(REVIEW_DEPARTMENTS[0]);
  const [show, setShow] = useState<string>("all"); // all | reviews | <department>
  useEffect(() => {
    if (subject.type !== "investor") return;
    fetch("/api/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setReviewsOn(j?.license?.featureFlags?.[CLIENT_REVIEWS_FLAG] === true))
      .catch(() => {});
  }, [subject.type]);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${base}/notes`, { cache: "no-store" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "failed");
      setNotes(Array.isArray(j.notes) ? j.notes : []);
      setFailed(false);
    } catch {
      setFailed(true);
      setNotes([]);
    }
  }, [base]);

  useEffect(() => { void load(); }, [load]);

  async function add() {
    const text = draft.trim();
    if (!text || saving) return;
    setSaving(true);
    try {
      const res =
        subject.type === "lead"
          ? await fetch(`${base}/notes`, {
              method: "POST",
              headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
              body: JSON.stringify({ note: text, activityType: "note" }),
            })
          : await fetch("/api/activities", {
              method: "POST",
              headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
              body: JSON.stringify({
                subjectType: "investor", subjectId: subject.id, kind: "note", notes: text,
                ...(reviewsOn && asReview ? { subject: reviewSubject(department) } : {}),
              }),
            });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? `Couldn't save the note (${res.status})`);
      setDraft("");
      notify.success(reviewsOn && asReview ? "Review added" : "Note added");
      await load();
      // The page's timeline and "last contact" read the same rows.
      router.refresh();
    } catch (e: any) {
      notify.error(e?.message ?? "Couldn't save the note", "Not saved");
    } finally {
      setSaving(false);
    }
  }

  async function saveEdit() {
    if (!editing || updating) return;
    const text = editing.text.trim();
    if (!text) return;
    if (text === editing.was.trim()) { setEditing(null); return; }
    setUpdating(true);
    try {
      const res = await fetch(editing.activityId ? `/api/activities/${editing.activityId}` : `${base}/notes`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({ at: editing.activityId ? undefined : editing.blockAt, notes: text, expectedNotes: editing.was }),
      });
      const j = await res.json().catch(() => ({}));
      if (res.status === 409) {
        await load();
        throw new Error("Someone else changed this note. Your text is still in the box: copy it, press Cancel and edit the latest note.");
      }
      if (!res.ok) throw new Error(j.error ?? `Couldn't save the note (${res.status})`);
      await load();
      setEditing(null);
      notify.success("Note updated");
      router.refresh();
    } catch (e: any) {
      notify.error(e?.message ?? "Couldn't save the note", "Not saved");
    } finally {
      setUpdating(false);
    }
  }

  const filtered = (notes ?? []).filter((n) => {
    if (!reviewsOn || show === "all") return true;
    const dept = reviewDepartmentOf(n.body);
    return show === "reviews" ? dept != null : dept === show;
  });
  const shown = !showAll ? filtered.slice(0, 5) : filtered;

  const body = (
    <div className="space-y-4">
      <div className="space-y-2">
        {reviewsOn && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="dash-seg" role="group" aria-label="Note or review">
              <button type="button" aria-pressed={!asReview} onClick={() => setAsReview(false)}>Note</button>
              <button type="button" aria-pressed={asReview} onClick={() => setAsReview(true)}>Portfolio review</button>
            </div>
            {asReview && (
              <select
                aria-label="Department"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="input-base text-sm w-auto"
              >
                {REVIEW_DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            )}
          </div>
        )}
        <label htmlFor={`note-${subject.id}`} className="sr-only">Add a note</label>
        <textarea
          id={`note-${subject.id}`}
          autoFocus={focus}
          value={draft}
          onChange={(e) => setDraft(e.target.value.slice(0, MAX))}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void add(); }}
          rows={3}
          placeholder={subject.type === "lead" ? "What did you discuss with this lead?" : reviewsOn && asReview ? `Review suggestions — ${department}` : "What did you discuss with this client?"}
          className="input-base w-full resize-y"
          disabled={saving}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-2xs text-muted-foreground">Ctrl + Enter to save</span>
          <button type="button" onClick={add} disabled={!draft.trim() || saving} className={buttonClass("primary", "sm", "gap-1.5")}>
            {saving && <Loader2 className="size-3.5 animate-spin" />} {reviewsOn && asReview ? "Add review" : "Add note"}
          </button>
        </div>
      </div>

      {reviewsOn && notes && notes.length > 0 && (
        <select
          aria-label="Show notes"
          value={show}
          onChange={(e) => setShow(e.target.value)}
          className="input-base text-sm w-auto"
        >
          <option value="all">All notes</option>
          <option value="reviews">All reviews</option>
          {REVIEW_DEPARTMENTS.map((d) => <option key={d} value={d}>Reviews · {d}</option>)}
        </select>
      )}
      {notes === null ? (
        <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading notes…</div>
      ) : failed ? (
        <p className="text-sm text-muted-foreground">Couldn&apos;t load the notes. Refresh the page to try again.</p>
      ) : notes.length === 0 ? (
        <InlineEmpty message="No notes yet. Notes you add here, and notes on logged calls and visits, show up here." />
      ) : filtered.length === 0 ? (
        <InlineEmpty message="No reviews for this department yet." />
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {shown.map((n) => (
            <li key={n.id} className="px-3 py-2.5">
              <div className="flex flex-wrap items-baseline gap-x-2 text-2xs text-muted-foreground">
                <span className="font-medium text-foreground">{n.title}</span>
                <span>{formatDate(n.at, "dateTime")}</span>
                {n.meta && <span>· {n.meta}</span>}
                {n.edited && (
                  <span>
                    · edited {formatDate(n.edited.at, "dateTime")}
                    {n.edited.by ? ` by ${n.edited.by}` : ""}
                  </span>
                )}
                {n.edit && editing?.key !== editKey(n.edit) && (
                  <button
                    type="button"
                    className="btn-icon ml-auto self-center"
                    aria-label={`Edit note of ${formatDate(n.at, "dateTime")}`}
                    title="Edit note"
                    disabled={updating}
                    onClick={() => setEditing({ ...n.edit!, key: editKey(n.edit!), was: n.edit!.text })}
                  >
                    <Pencil className="size-3.5" />
                  </button>
                )}
              </div>
              {n.edit && editing?.key === editKey(n.edit) ? (
                <div className="mt-2 space-y-2">
                  <textarea
                    value={editing.text}
                    onChange={(e) => setEditing({ ...editing, text: e.target.value.slice(0, MAX) })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void saveEdit();
                      if (e.key === "Escape") setEditing(null);
                    }}
                    rows={Math.min(10, Math.max(3, editing.text.split("\n").length + 1))}
                    aria-label="Edit note"
                    className="input-base w-full resize-y"
                    disabled={updating}
                    autoFocus
                  />
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setEditing(null)} disabled={updating} className={buttonClass("ghost", "sm")}>
                      Cancel
                    </button>
                    <button type="button" onClick={saveEdit} disabled={!editing.text.trim() || updating} className={buttonClass("primary", "sm", "gap-1.5")}>
                      {updating && <Loader2 className="size-3.5 animate-spin" />} Save
                    </button>
                  </div>
                </div>
              ) : (
                <p className="mt-1 whitespace-pre-wrap break-words text-sm">{n.body}</p>
              )}
            </li>
          ))}
        </ul>
      )}
      {filtered.length > 5 && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className={buttonClass("ghost", "sm")}>
          {showAll ? "Show fewer" : `Show all ${filtered.length} notes`}
        </button>
      )}

      {internalNote && internalNote.trim() && (
        <div>
          <div className="mb-1 text-xs text-muted-foreground">Internal notes</div>
          <p className="whitespace-pre-wrap text-sm">{internalNote}</p>
        </div>
      )}
    </div>
  );

  if (bare) return body;
  return (
    <Card>
      <CardHeader title="Notes" icon={<StickyNote className="size-4" />} />
      <CardBody>{body}</CardBody>
    </Card>
  );
}
