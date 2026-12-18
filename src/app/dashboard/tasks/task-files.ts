"use client";

/**
 * One list of a task's files, shared by the task's Attachments panel and each
 * sub-task's own files (2026-12-18), so a file attached on a sub-task shows in
 * both at once and a file removed in one place goes from the other.
 */

import { useEffect, useSyncExternalStore } from "react";
import { TASK_ATTACHMENTS_FLAG } from "@/lib/tasks/upload-attachments";

export type TaskFile = {
  id: string;
  fileName: string;
  contentType: string | null;
  sizeBytes: number | null;
  uploaderName: string | null;
  createdAt: string;
  /** The sub-task the file is on; null = the task itself. */
  subTaskId?: string | null;
};

type Entry = { items: TaskFile[] | null; listeners: Set<() => void>; inflight: boolean; fetchedAt: number };
const store = new Map<string, Entry>();

function entry(taskId: string): Entry {
  let e = store.get(taskId);
  if (!e) {
    e = { items: null, listeners: new Set(), inflight: false, fetchedAt: 0 };
    store.set(taskId, e);
  }
  return e;
}

export function setTaskFiles(taskId: string, update: (prev: TaskFile[]) => TaskFile[]) {
  const e = entry(taskId);
  e.items = update(e.items ?? []);
  e.listeners.forEach((l) => l());
}

/** Read afresh each time the task is opened (a teammate may have added a file), not on every re-render. */
function load(taskId: string) {
  const e = entry(taskId);
  if (e.inflight || Date.now() - e.fetchedAt < 2000) return;
  e.inflight = true;
  fetch(`/api/tasks/${taskId}/attachments`)
    .then((r) => (r.ok ? r.json() : { attachments: [] }))
    .then((j) => {
      e.items = Array.isArray(j.attachments) ? j.attachments : [];
    })
    .catch(() => {
      e.items = e.items ?? [];
    })
    .finally(() => {
      e.inflight = false;
      e.fetchedAt = Date.now();
      e.listeners.forEach((l) => l());
    });
}

/** The task's files (null while loading). */
export function useTaskFiles(taskId: string): TaskFile[] | null {
  const e = entry(taskId);
  const items = useSyncExternalStore(
    (cb) => {
      e.listeners.add(cb);
      return () => {
        e.listeners.delete(cb);
      };
    },
    () => e.items,
    () => null,
  );
  useEffect(() => {
    load(taskId);
  }, [taskId]);
  return items;
}

/** The firm's taskAttachmentsMulti and attachmentsTable flags — asked once per page load. */
let flagsP: Promise<{ multi: boolean; table: boolean }> | null = null;
export const loadTaskFileFlags = () =>
  (flagsP ??= fetch("/api/me")
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => ({
      multi: j?.license?.featureFlags?.[TASK_ATTACHMENTS_FLAG] === true,
      table: j?.license?.featureFlags?.attachmentsTable === true,
    }))
    .catch(() => ({ multi: false, table: false })));
