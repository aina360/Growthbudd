/**
 * Sheet view — sending one row's changes, and reading what came back.
 *
 * Each row goes through the record's own save, one at a time and in its own
 * transaction, so one bad row never holds up the rest and every rule of the
 * record's page applies here unchanged.
 */
import { maskPan } from "@/lib/investors/pan-display";
import { COMPLETING } from "@/lib/tasks/status-choices";
import { clientRequests, leadRequests, type SheetRequest } from "./cells";
import type { SheetModule } from "./core";
import type { Row, SheetModel } from "./model";
import { entryRequests } from "./entries";
import { taskRequests } from "./tasks";

/** Which cell a field of the API's body belongs to. */
const CELL_OF: Record<string, string> = { address: "city", addressAsOpened: "city", reviewFrequencyDays: "reviewFrequency" };

type Reply = { approvalStatus?: string; status?: string; error?: string; code?: string; field?: string; issues?: Array<{ path?: Array<string | number> }>; conflicts?: Record<string, string>; by?: string | null };

/** "approval": saved, but the task now waits for sign-off instead of completing. */
export type RowResult = "saved" | "approval" | "clash" | "refused" | "failed" | "signed_out";

function requestsOf(module: SheetModule, row: Row, to: Record<string, string>, was: Record<string, string>): SheetRequest[] {
  if (module === "tasks") return taskRequests(row.id, to, row);
  if (module === "entries") return entryRequests(row.id, to, was);
  return (module === "leads" ? leadRequests : clientRequests)(row.id, to, was);
}

export async function saveRow(model: SheetModel, module: SheetModule, row: Row, send: typeof fetch = fetch): Promise<RowResult> {
  const { to, was } = model.changesOf(row);
  let result: RowResult = "saved";
  const queue = requestsOf(module, row, to, was);
  let again = false;
  for (let i = 0; i < queue.length; i++) {
    const q = queue[i];
    let res: Response;
    try {
      res = await send(q.url, { method: q.method, headers: { "content-type": "application/json" }, body: JSON.stringify(q.body) });
    } catch {
      return "failed";
    }
    if (res.ok) {
      const sent = Object.fromEntries(q.keys.map((k) => [k, to[k]]));
      let shown = sent.pan ? { ...sent, pan: maskPan(sent.pan) as string } : sent;
      // A task that needs approval is submitted, not completed: the status stays as it was.
      if (module === "tasks" && COMPLETING.has(sent.status ?? "")) {
        const j = (await res.json().catch(() => ({}))) as Reply;
        if (j.approvalStatus === "pending" && j.status !== "completed") {
          shown = { ...shown, status: row.was.status };
          result = "approval";
        }
      }
      model.saved(row, sent, shown);
      continue;
    }
    const j = (await res.json().catch(() => ({}))) as Reply;
    if (res.status === 401) return "signed_out";
    if (res.status >= 500 || res.status === 429) return "failed";
    if (j.code === "conflict" && j.conflicts) {
      // It already says what this save would make it (an RM given to one member
      // reaches the whole family): nothing to ask, so send it again from there.
      if (!again && Object.entries(j.conflicts).every(([k, v]) => v === to[k])) {
        again = true;
        q.body = { ...q.body, expected: { ...(q.body.expected as Record<string, string>), ...j.conflicts } };
        i--;
        continue;
      }
      model.clashed(row, j.conflicts, j.by ?? null);
      result = "clash";
      continue;
    }
    // Put the reason on the cell it is about; when the CRM does not say, on every cell of this request.
    const named = [j.field, ...(j.issues ?? []).map((i) => String(i.path?.[0] ?? ""))]
      .filter((f): f is string => !!f)
      .map((f) => CELL_OF[f] ?? f)
      .filter((f) => q.keys.includes(f));
    const why = !j.error || j.error === "invalid body" ? "The CRM did not accept this value" : j.error;
    model.refuse(row, named.length ? [...new Set(named)] : q.keys, why);
    if (result === "saved") result = "refused";
  }
  return result;
}

/**
 * Three rows at a time: quick, and easy on the database. One at a time when a
 * client gets a new RM, because that moves the whole family and two members
 * saved together would write the same rows.
 */
export async function saveRows(
  model: SheetModel, module: SheetModule, rows: Row[], onEach: (done: number) => void, send: typeof fetch = fetch,
): Promise<Record<RowResult, number>> {
  const out: Record<RowResult, number> = { saved: 0, approval: 0, clash: 0, refused: 0, failed: 0, signed_out: 0 };
  const queue = [...rows];
  let done = 0;
  const lanes = module === "clients" && rows.some((r) => "rmId" in model.changesOf(r).to) ? 1 : 3;
  await Promise.all(Array.from({ length: lanes }, async () => {
    for (let row = queue.shift(); row; row = queue.shift()) {
      const r = await saveRow(model, module, row, send);
      out[r]++;
      if (r === "signed_out") queue.length = 0;
      onEach(++done);
    }
  }));
  return out;
}
