"use client";

/**
 * "Edit requests" on a saved task — add a scheme, change one, copy one, remove
 * one — on the table the New task form uses (every firm). Who: the assignee, a
 * collaborator, the creator or a manager. The task's type, total and mode follow the rows, and so
 * does its draft Business entry (lib/tasks/book-business rebookBusinessFromLines).
 */

import { useEffect, useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useFirmFlags } from "@/components/common/FirmFlags";
import { promptDialog } from "@/components/ui/ConfirmProvider";
import { useToast } from "@/components/ui/Toast";
import { RequestTable } from "@/components/tasks/RequestTable";
import { TaskRequestSummary } from "@/components/tasks/TaskRequestSummary";
import { PREFERRED_BANK_FLAG } from "@/lib/investors/bank-choice";
import { lineValuesOf, tableLinesOf, type FamilyMember, type LineValues } from "@/lib/tasks/line-values";
import { LEAD_REQUESTS_FLAG, SERVICE_ROW_STATUS_FLAG, requestLeadId } from "@/lib/tasks/lead-requests";
import { requestClientId, requestMark, rowMark, storedLines } from "@/lib/tasks/request-edit";
import { NO_FINANCIAL_MODE_FLAG, TRANSACTION_MODE_FLAG, titleForLines } from "@/lib/tasks/request-lines";
import { ROW_STATUSES_FLAG, SIP_START_DATE_FLAG, TASK_PLATFORM_FLAG, TRANSACT_THROUGH_FLAG, type TableLine, type TxnStatus } from "@/lib/tasks/request-table-rules";
import { rowSyncScope, rowsRead, taskMoveForRows, taskMoveTo, taskWord, withStatuses } from "@/lib/tasks/row-status-sync";
import { workStatusLabel } from "@/lib/tasks/work-status";
import { SIF_SCHEMES_FLAG } from "@/lib/schemes/sif-flag";
import { EXTRA_FINANCIAL_FLAG, TRIMMED_FINANCIAL_FLAG, MORE_SERVICE_TYPES_FLAG, OWN_SERVICE_LIST_FLAG, SIF_REQUESTS_FLAG, categoryOfType } from "@/lib/tasks/request-types";

type TaskLike = {
  id: string;
  title: string;
  type?: string | null;
  meta: unknown;
  status: string;
  subjectType?: string | null;
  subjectId?: string | null;
  relatedInvestorId?: string | null;
  investorName?: string | null;
  relatedLeadId?: string | null;
  leadName?: string | null;
};

export function TaskRequestEditor({
  task,
  mayEdit,
  onEditing,
  onSaved,
}: {
  task: TaskLike;
  mayEdit: boolean;
  /** Open or closed — the task's own Save waits for these rows. */
  onEditing: (open: boolean) => void;
  /** Saved; `title` when the suggested title followed the rows, `task` as it is now. */
  onSaved: (title?: string, task?: { status?: string; remarks?: string | null }) => void;
}) {
  const toast = useToast();
  const category = categoryOfType(task.type);
  const clientId = requestClientId(task) ?? "";
  const flags = useFirmFlags();
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [opened, setOpened] = useState<{ mark: string; title: string } | null>(null);
  const [lines, setLines] = useState<LineValues[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const open = opened !== null;
  // A row's status shows as picked until the task comes back with it.
  const [picked, setPicked] = useState<Record<number, TxnStatus>>({});
  const [marking, setMarking] = useState(false);
  useEffect(() => setPicked({}), [task.meta]);

  useEffect(() => {
    if (!open || !clientId) return;
    let gone = false;
    const get = (url: string) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    // Someone who cannot open the client still sees the people already on the rows.
    void get(`/api/investors/${clientId}/family-members`).then((j) => !gone && Array.isArray(j?.members) && setMembers(j.members));
    return () => {
      gone = true;
    };
  }, [open, clientId]);

  if (category === "general") return null;

  const on = (flag: string) => flags[flag] === true;
  const forLead = !clientId && !!requestLeadId(task) && on(LEAD_REQUESTS_FLAG);
  const whoName = (forLead ? task.leadName : task.investorName) ?? "";
  const stored = storedLines(task.type, task.meta, { id: clientId, name: whoName });
  // Each row's status and the task's own follow each other (flag taskRowStatusSync).
  const scope = rowSyncScope(flags);
  const read = scope ? rowsRead(task, stored, flags) : undefined;
  // A value a row already holds is kept even where the firm's switch is off now.
  const sipStartDate = on(SIP_START_DATE_FLAG) || stored.some((l) => l.startDate);
  const bankChoice = on(PREFERRED_BANK_FLAG) || stored.some((l) => l.preferredBank);
  const transactThrough = on(TRANSACT_THROUGH_FLAG);
  const platform = on(TASK_PLATFORM_FLAG) || transactThrough || stored.some((l) => l.platform);
  const people: FamilyMember[] = [...members];
  for (const p of [{ id: clientId, name: task.investorName ?? "Client" }, ...stored.map((l) => ({ id: l.investorId, name: l.investorName }))]) {
    if (p.id && !people.some((m) => m.id === p.id)) people.push({ ...p, role: "", isSelf: p.id === clientId });
  }

  function start() {
    setLines((read ? withStatuses(stored, read) : stored).map(lineValuesOf));
    setErr(null);
    // A title the rows suggested follows them; one somebody typed stays.
    const suggested = titleForLines(stored, whoName);
    setOpened({ mark: requestMark(task.type, task.meta), title: suggested });
    onEditing(true);
  }
  function close() {
    setOpened(null);
    onEditing(false);
  }

  /** The reason the task asks when these rows close it; null = the person backed out. */
  async function reasonFor(after: TableLine[], pick?: TxnStatus): Promise<{ workStatusReason?: string } | null> {
    const to = taskMoveForRows(task, stored, after, flags, pick);
    if (!to || !taskMoveTo(to).reason) return {};
    const label = workStatusLabel(to);
    const answer = await promptDialog({ title: label, label: "Reason", placeholder: `Why is it ${label}?`, multiline: true, maxLength: 2000, confirmLabel: "Save" });
    return answer?.trim() ? { workStatusReason: answer.trim() } : null;
  }

  async function setStatus(row: number, status: TxnStatus) {
    const line = stored[row];
    if (!line) return;
    const reason = read ? await reasonFor(withStatuses(stored, read.map((s, i) => (i === row ? status : s))), status) : {};
    if (!reason) return;
    setPicked((p) => ({ ...p, [row]: status }));
    setMarking(true);
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...reason, rowStatus: { row, status, mark: rowMark(line) } }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error ?? "Couldn't save the status");
      if (j?.requestWarn) toast.warning(j.requestNote, "Status saved");
      else toast.success(j?.requestNote ?? "Transaction status saved.", "Status saved");
      onSaved(undefined, j);
    } catch (e) {
      setPicked((p) => {
        const { [row]: _gone, ...rest } = p;
        return rest;
      });
      toast.error((e as Error).message, "Status not saved");
    } finally {
      setMarking(false);
    }
  }

  async function save() {
    if (!opened) return;
    const table = tableLinesOf(
      lines,
      { clientId, clientName: whoName, lead: forLead, members: people },
      { sipStartDate, bankChoice, platform, redemptionRoute: on("redemptionOnlineOffline") },
    );
    if ("error" in table) {
      setErr(table.error);
      return;
    }
    const nextTitle = titleForLines(table.lines, whoName);
    const title = opened.title && task.title === opened.title && nextTitle && nextTitle !== task.title ? nextTitle : undefined;
    const reason = scope ? await reasonFor(table.lines) : {};
    if (!reason) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...reason, ...(title ? { title: title.slice(0, 200) } : {}), requestEdit: { lines: table.lines, mark: opened.mark } }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error ?? "Couldn't save the requests");
      if (j?.requestWarn) toast.warning(j.requestNote, "Requests saved");
      else toast.success(j?.requestNote ?? "The task's requests were updated.", "Requests saved");
      close();
      onSaved(title?.slice(0, 200), j);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="space-y-2">
        <TaskRequestSummary type={task.type} meta={task.meta} read={read} status={mayEdit ? { set: setStatus, picked, saving: marking, forLead: !clientId } : undefined} platformLabel={transactThrough ? "Transact Through" : undefined} serviceStatus={on(SERVICE_ROW_STATUS_FLAG)} />
        {mayEdit &&
          (clientId || forLead ? (
            <Button size="sm" variant="secondary" icon={<Pencil className="size-3.5" aria-hidden />} onClick={start}>
              Edit requests
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground">Link the client under Related to add or edit requests.</p>
          ))}
      </div>
    );
  }

  const closed = task.status === "completed" || task.status === "cancelled";
  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <RequestTable
        lines={lines}
        members={people}
        category={category}
        onChange={setLines}
        transactionModes={on(TRANSACTION_MODE_FLAG)}
        noFinancialMode={on(NO_FINANCIAL_MODE_FLAG)}
        redemptionRoute={on("redemptionOnlineOffline")}
        more={on(MORE_SERVICE_TYPES_FLAG)}
        sipStartDate={sipStartDate}
        bankChoice={bankChoice}
        platform={platform}
        ownList={on(OWN_SERVICE_LIST_FLAG)}
        extraFinancial={on(EXTRA_FINANCIAL_FLAG)}
        trimFinancial={on(TRIMMED_FINANCIAL_FLAG)}
        transactThrough={transactThrough}
        rowStatuses={on(ROW_STATUSES_FLAG)}
        serviceStatus={on(SERVICE_ROW_STATUS_FLAG)}
        unmarked={scope ? taskWord(task, scope) : undefined}
        forLead={forLead}
        sifRequests={on(SIF_REQUESTS_FLAG)}
        sifSearch={on(SIF_SCHEMES_FLAG)}
      />
      {err && (
        <p role="alert" className="text-xs text-destructive">
          {err}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {closed && (
          <p className="mr-auto text-xs text-muted-foreground">This task is {task.status}: a Business entry it booked is not changed.</p>
        )}
        <Button size="sm" variant="ghost" onClick={close} disabled={busy}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" onClick={save} loading={busy}>
          Save requests
        </Button>
      </div>
    </div>
  );
}
