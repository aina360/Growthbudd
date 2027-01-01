"use client";

import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * New Task form — Module 18 spec.
 *
 *   1. Title + description + remarks
 *   2. Related-entity pickers — Client (InvestorLookup), Lead, Meeting
 *   3. Type, Priority, Due date (department comes from the assignee, server-side)
 *   4. Assignee (defaults to creator on backend)
 *
 * The related-entity pickers all populate the same task row; whichever
 * is set first also seeds the legacy subjectType/subjectId so existing
 * queries keep working.
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronDown,
  SlidersHorizontal,
  ListChecks,
  Save,
  Loader2,
  X,
  Search,
  Sparkles,
  Users,
  Calendar,
  LayoutTemplate,
  Plus,
  Bell,
  ShieldCheck,
} from "lucide-react";
import { InvestorLookup } from "@/components/common/InvestorLookup";
import { TaskTypeChips } from "@/components/tasks/TaskTypeChips";
import { clearedHeld } from "@/lib/tasks/held-schemes";
import { EQUITY_TASKS_FLAG, EXTRA_FINANCIAL_FLAG, TRIMMED_FINANCIAL_FLAG, MORE_SERVICE_TYPES_FLAG, OWN_SERVICE_LIST_FLAG, REQUEST_TYPE_BY_KEY, SIF_REQUESTS_FLAG, categoryOfType, type TaskCategory } from "@/lib/tasks/request-types";
import { LEAD_REQUESTS_FLAG, SERVICE_ROW_STATUS_FLAG } from "@/lib/tasks/lead-requests";
import { ROW_STATUSES_FLAG, SIP_START_DATE_FLAG, TASK_PLATFORM_FLAG, TRANSACT_THROUGH_FLAG } from "@/lib/tasks/request-table-rules";
import { SIF_SCHEMES_FLAG } from "@/lib/schemes/sif-flag";
import { useFirmFlag } from "@/components/common/FirmFlags";
import { MANUAL_SUB_TASKS_FLAG } from "@/lib/tasks/manual-sub-tasks";
import { PREFERRED_BANK_FLAG } from "@/lib/investors/bank-choice";
import { notify } from "@/components/ui/Toast";
import { RmSelector } from "@/components/common/RmSelector";
import { SelectField } from "@/components/ui/SelectField";
import { DateField } from "@/components/ui/DateField";
import { DateTimeField } from "@/components/ui/DateTimeField";
import { addMinutesInput, fromIstInput, istDayInput, istMinuteInput, istNowInput } from "@/lib/dates/ist-input";
import { DUE_AFTER_MINUTES, dueAfterEntryPick, TASK_TIMES_FLAG } from "@/lib/tasks/task-times";
import { TASK_ASSIGN_TO_FLAG } from "@/lib/tasks/form-layout";
import { TaskFilePicker } from "@/components/tasks/TaskFilePicker";
import { uploadTaskFiles } from "@/lib/tasks/upload-attachments";
import { RequestTable } from "@/components/tasks/RequestTable";
import type { TableLine } from "@/lib/tasks/request-table-rules";
import { emptyLine, lineValuesOf, tableLinesOf, type FamilyMember, type LineValues } from "@/lib/tasks/line-values";
import {
  TRANSACTION_MODE_FLAG,
  NO_FINANCIAL_MODE_FLAG,
  channelOfLines,
  checklistForLines,
  taskTypeForLines,
  titleForLines,
  totalOfLines,
} from "@/lib/tasks/request-lines";
import { customReminder, reminderInstant } from "@/lib/tasks/due";
import { TeamMultiSelect } from "@/components/common/TeamMultiSelect";
import { MAX_COLLABORATORS } from "@/lib/tasks/collaborators";
import { TASK_OWNER_FLAG } from "@/lib/tasks/owner";
import { formatDate, humanise } from "@/lib/format";

type TaskTemplate = {
  id: string;
  name: string;
  description: string | null;
  taskType: string | null;
  department: string | null;
  priority: string | null;
  dueOffsetDays: number | null;
  subtasks: Array<{ id: string; text: string }>;
  isActive: boolean;
};

/** A sub-task: optionally delegated to a teammate with its own due date
 *  (TaskChecklistItem.assigneeId / actionDate — the task drawer shows both). */
type ChecklistItem = { id: string; text: string; done: boolean; assigneeId?: string | null; actionDate?: string };

/** General types the form's Type <SelectField> knows natively. Every other
 *  type of task is a table of requests (RequestTable). */
const KNOWN_TYPES = ["follow_up"];

export default function NewTaskPage() {
  const router = useRouter();
  /** The firm's `taskTimesFromNow` flag: entry this minute, due 15 minutes later, times can be typed. */
  const fromNow = useFirmFlag(TASK_TIMES_FLAG);
  /** The firm's `taskAssignToLayout` flag: "Assign To", and the title after the type of task. */
  const assignToLayout = useFirmFlag(TASK_ASSIGN_TO_FLAG);
  // The entry moment the form opens on. Left alone, the server stamps the real "now".
  const [entryDefault] = useState(() => (fromNow ? istMinuteInput() : istNowInput()));
  const [form, setForm] = useState({
    title: "",
    description: "",
    type: "follow_up",
    customType: "", // name entered when type === "custom"
    priority: "normal",
    entryDate: entryDefault, // now (India); the person may change the day and time
    // Date and time, India: 3 days on at 10:00 am — or, from now, 15 minutes after entry.
    dueDate: fromNow ? addMinutesInput(entryDefault, DUE_AFTER_MINUTES) : istDayInput(3),
    assigneeId: "",
    ownerId: "", // who the task is from (flag taskOwnerPicker); blank = me
    collaboratorIds: [] as string[],
    remarks: "",
    requiresApproval: false,
    reminder: "none", // none | at_due | 1h | 3h | 1d | 2d | 1w (relative to due) | custom
    reminderAt: "", // date and time, India — when reminder === "custom"
    recurrence: "", // "" = one-off
    recurrenceUntil: "",
    relatedInvestorId: "",
    relatedInvestorName: "",
    relatedLeadId: "",
    relatedLeadName: "",
    relatedMeetingId: "",
    relatedMeetingLabel: "",
  });
  // Who the task is about, chosen first (as on New meeting): a client or a lead, never both.
  const [forKind, setForKind] = useState<"client" | "lead">("client");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // A picked meeting belongs to one client or lead: changing who drops it.
  const forId = forKind === "client" ? form.relatedInvestorId : form.relatedLeadId;
  const whoName = forKind === "client" ? form.relatedInvestorName : form.relatedLeadName;
  useEffect(() => {
    setForm((s) => (s.relatedMeetingId ? { ...s, relatedMeetingId: "", relatedMeetingLabel: "" } : s));
  }, [forId]);

  // ── Financial / non-financial / insurance requests ──
  // The category picks the list; each row of the table is one request, and the
  // rows give the task its type and starting checklist (lib/tasks/request-lines).
  const [category, setCategory] = useState<TaskCategory>("general");
  /** Set when the rows filled the checklist, so they may replace it — never
   *  one the user typed or a template brought. */
  const [autoChecklistKey, setAutoChecklistKey] = useState<string | null>(null);
  /** The firm's `redemptionOnlineOffline` flag: a redemption row must say Online / Offline. */
  const [redemptionRoute, setRedemptionRoute] = useState(false);
  /** The firm's `sipStartDate` flag: a SIP registration row asks its start date. */
  const [sipStartDate, setSipStartDate] = useState(false);
  /** The firm's `preferredBankChoice` flag: pick the bank on a purchase, redemption or SIP row. */
  const [bankChoice, setBankChoice] = useState(false);
  /** The firm's `taskPlatform` flag: a Financial row picks its platform. */
  const [platformOn, setPlatformOn] = useState(false);
  const [transactThrough, setTransactThrough] = useState(false);
  const [rowStatuses, setRowStatuses] = useState(false);
  const [serviceStatus, setServiceStatus] = useState(false);
  const [leadRequests, setLeadRequests] = useState(false);
  /** The firm's `manualSubTasks` flag: a request brings no sub-tasks. */
  const manualSubTasks = useFirmFlag(MANUAL_SUB_TASKS_FLAG);
  /** The firm's `ownServiceList` flag: its own non-financial list. */
  const [ownList, setOwnList] = useState(false);
  const [extraMoney, setExtraMoney] = useState(false);
  const [trimMoney, setTrimMoney] = useState(false);
  const [sifRequests, setSifRequests] = useState(false);
  const [sifSearch, setSifSearch] = useState(false);
  /** The firm's `taskTransactionMode` flag: a Financial row asks NSE / CAMS / Physical. */
  const [transactionModes, setTransactionModes] = useState(false);
  /** The firm's `taskNoFinancialMode` flag: a Financial row asks no Mode. */
  const [noFinancialMode, setNoFinancialMode] = useState(false);
  /** The firm's `moreServiceTypes` flag: the longer non-financial list. */
  const [moreServices, setMoreServices] = useState(false);
  /** The firm's `equityTasks` flag: Equity Team as a type of task. */
  const [equityOn, setEquityOn] = useState(false);
  /** Files picked here go up once the task exists. */
  const [files, setFiles] = useState<File[]>([]);
  const [uploadNote, setUploadNote] = useState<string | null>(null);
  /** The type of task chosen is asked as a table, with only its own requests. */
  const reqMode = category !== "general";
  const [lines, setLines] = useState<LineValues[]>([]);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  /** The title the table last suggested — replaced as rows change, never one the user typed. */
  const lastAutoTitle = useRef("");
  /** The signed-in user: the assignee when "Assign to" is left blank. */
  const [myId, setMyId] = useState("");
  /** Task owner picker (flag taskOwnerPicker). */
  const [ownerOn, setOwnerOn] = useState(false);
  const assignee = form.assigneeId || myId;
  useEffect(() => {
    (async () => {
      try {
        const r = await fetch("/api/me");
        if (!r.ok) return;
        const j = await r.json();
        setMyId(j?.user?.id ?? "");
        setRedemptionRoute(j?.license?.featureFlags?.redemptionOnlineOffline === true);
        setSipStartDate(j?.license?.featureFlags?.[SIP_START_DATE_FLAG] === true);
        setBankChoice(j?.license?.featureFlags?.[PREFERRED_BANK_FLAG] === true);
        setPlatformOn(j?.license?.featureFlags?.[TASK_PLATFORM_FLAG] === true);
        setTransactThrough(j?.license?.featureFlags?.[TRANSACT_THROUGH_FLAG] === true);
        setRowStatuses(j?.license?.featureFlags?.[ROW_STATUSES_FLAG] === true);
        setServiceStatus(j?.license?.featureFlags?.[SERVICE_ROW_STATUS_FLAG] === true);
        setLeadRequests(j?.license?.featureFlags?.[LEAD_REQUESTS_FLAG] === true);
        setTransactionModes(j?.license?.featureFlags?.[TRANSACTION_MODE_FLAG] === true);
        setNoFinancialMode(j?.license?.featureFlags?.[NO_FINANCIAL_MODE_FLAG] === true);
        setOwnList(j?.license?.featureFlags?.[OWN_SERVICE_LIST_FLAG] === true);
        setExtraMoney(j?.license?.featureFlags?.[EXTRA_FINANCIAL_FLAG] === true);
        setTrimMoney(j?.license?.featureFlags?.[TRIMMED_FINANCIAL_FLAG] === true);
        setSifRequests(j?.license?.featureFlags?.[SIF_REQUESTS_FLAG] === true);
        setSifSearch(j?.license?.featureFlags?.[SIF_SCHEMES_FLAG] === true);
        setMoreServices(j?.license?.featureFlags?.[MORE_SERVICE_TYPES_FLAG] === true);
        setEquityOn(j?.license?.featureFlags?.[EQUITY_TASKS_FLAG] === true);
        setOwnerOn(j?.license?.featureFlags?.[TASK_OWNER_FLAG] === true);
      } catch {
        /* the flag is optional — the ordinary form still works */
      }
    })();
  }, []);
  // Opened from a client's page ("Add task" in its More menu): that client is
  // already picked, and saving returns there. Their name comes from the
  // family-members route, which applies the viewer's own access.
  const [backToClient, setBackToClient] = useState("");
  // Opened from the calendar's "+ Task" on a day: that day is the due date.
  useEffect(() => {
    const due = new URLSearchParams(window.location.search).get("due") ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return;
    dueTouched.current = true;
    setForm((s) => ({ ...s, dueDate: `${due}T${fromNow ? s.dueDate.slice(11, 16) : "10:00"}` }));
  }, []);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const id = q.get("investorId") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) return;
    if (q.get("from") === "client") setBackToClient(id);
    let gone = false;
    (async () => {
      try {
        const r = await fetch(`/api/investors/${id}/family-members`);
        if (!r.ok || gone) return;
        const j = await r.json();
        const me = Array.isArray(j.members) ? j.members.find((m: { isSelf?: boolean }) => m.isSelf) : null;
        if (me?.name && !gone) pickClient(id, me.name);
      } catch {
        /* the picker still works by hand */
      }
    })();
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Opened from a proposal ("Assign task"): the client and every scheme, folio
  // and amount come from it, so only the assignee is left to pick.
  const [fromProposal, setFromProposal] = useState("");
  const [leftOut, setLeftOut] = useState<string | null>(null);
  const [filling, setFilling] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const id = q.get("proposal") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) return;
    const part = q.get("part") === "insurance" ? "insurance" : "financial";
    let gone = false;
    setFilling(true);
    (async () => {
      const r = await fetch(`/api/proposals/${id}/task-lines`).catch(() => null);
      const j = r ? await r.json().catch(() => null) : null;
      if (gone) return;
      if (!r?.ok || !j) {
        setErr(j?.error ?? "The proposal could not be read. Add the requests by hand.");
        return;
      }
      setFromProposal(id);
      setForm((s) => ({ ...s, relatedInvestorId: j.clientId, relatedInvestorName: j.clientName, description: s.description || j.description || "" }));
      const list = await loadMembers(j.clientId, j.clientName);
      if (gone) return;
      const ids = new Set(list.map((m) => m.id));
      const rows = ((j[part] ?? []) as Array<Partial<TableLine>>);
      const mine = rows.filter((l) => ids.has(String(l.investorId)));
      // Never moved onto the client: they would be the wrong person's transactions.
      if (mine.length < rows.length) setLeftOut(`${rows.length - mine.length} of ${rows.length} requests are for a family member you cannot open, so they are not here.`);
      if (mine.length) {
        setCategory(part);
        setLines(mine.map(lineValuesOf));
      }
    })().finally(() => {
      if (!gone) setFilling(false);
    });
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Task templates ──
  const [templates, setTemplates] = useState<TaskTemplate[]>([]);
  // Known once the fetch settles, so "no templates yet" never flashes first.
  const [templatesLoaded, setTemplatesLoaded] = useState(false);
  const [templateId, setTemplateId] = useState("");
  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [titleTouched, setTitleTouched] = useState(false);
  // "More options" is closed by default, but never hides something that is
  // already set — a template or an earlier edit that touched an advanced
  // field keeps the section open so the user can see what will be saved.
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch("/api/task-templates");
        if (!r.ok) return;
        const j = await r.json();
        setTemplates(Array.isArray(j.templates) ? j.templates : []);
      } catch {
        /* templates are optional — ignore */
      } finally {
        setTemplatesLoaded(true);
      }
    })();
  }, []);

  function applyTemplate(id: string) {
    setTemplateId(id);
    if (!id) {
      // "— blank task —": drop template-derived sub-tasks; leave typed fields alone.
      setChecklist([]);
      if (!titleTouched) set("title", "");
      return;
    }
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    // A template whose type is a financial / non-financial request opens that
    // request (an old bare "financial" opens the category only).
    const tplCategory = categoryOfType(t.taskType);
    if (t.taskType && tplCategory !== "general") {
      // The template's request becomes the first row.
      setCategory(tplCategory);
      setLines([emptyLine(form.relatedInvestorId, REQUEST_TYPE_BY_KEY[t.taskType] ? t.taskType : "")]);
    }
    setAutoChecklistKey(null); // the template's own sub-tasks win
    setForm((s) => {
      const next = { ...s };
      if (!titleTouched || !s.title.trim()) next.title = t.name;
      if (t.description && !s.description.trim()) next.description = t.description;
      if (t.taskType) {
        if (tplCategory !== "general") {
          next.type = "follow_up"; // the saved type comes from the rows
          next.customType = "";
        } else if (KNOWN_TYPES.includes(t.taskType)) {
          next.type = t.taskType;
          next.customType = "";
        } else {
          next.type = "custom";
          next.customType = t.taskType;
        }
      }
      if (t.priority && ["low", "normal", "high", "urgent"].includes(t.priority))
        next.priority = t.priority;
      // A template's days on; from now, at 15 minutes past the entry time rather than 10:00.
      if (t.dueOffsetDays != null && !(fromNow && t.dueOffsetDays === 0)) {
        dueTouched.current = true;
        next.dueDate = istDayInput(t.dueOffsetDays, fromNow ? s.dueDate.slice(11, 16) : undefined);
      }
      return next;
    });
    setChecklist(
      (t.subtasks ?? []).map((st) => ({
        id: st.id || crypto.randomUUID(),
        text: st.text,
        done: false,
      }))
    );
  }

  function set<K extends keyof typeof form>(k: K, v: (typeof form)[K]) {
    setForm((s) => ({ ...s, [k]: v }));
  }

  // From now: until the person sets them, the entry moment keeps up with the clock and the due time
  // with it, so what is on screen is what gets saved. A person changing the Entry time does not move Due.
  const entryTouched = useRef(false);
  const dueTouched = useRef(false);
  useEffect(() => {
    if (!fromNow) return;
    const tick = () => {
      if (entryTouched.current) return;
      const now = istMinuteInput();
      setForm((s) => {
        const dueDate = dueTouched.current ? s.dueDate : addMinutesInput(now, DUE_AFTER_MINUTES);
        return s.entryDate === now && s.dueDate === dueDate ? s : { ...s, entryDate: now, dueDate };
      });
    };
    tick();
    const timer = setInterval(tick, 10_000);
    return () => clearInterval(timer);
  }, [fromNow]);
  function pickEntry(v: string) {
    entryTouched.current = true;
    setForm((s) => ({ ...s, entryDate: v, dueDate: fromNow && !dueTouched.current ? dueAfterEntryPick(v, s.entryDate, s.dueDate) : s.dueDate }));
  }
  function pickDue(v: string) {
    dueTouched.current = true;
    set("dueDate", v);
  }

  function changeCategory(c: TaskCategory) {
    if (c === category) return;
    setCategory(c);
    if (autoChecklistKey) {
      setChecklist([]);
      setAutoChecklistKey(null);
    }
    if (c !== "general") {
      // Rows of another type go: keep who each row is for, start the request again.
      const kept = lines.filter((l) => !l.requestKey || REQUEST_TYPE_BY_KEY[l.requestKey]?.category === c);
      setLines(kept.length ? kept : [emptyLine(lines[0]?.investorId || form.relatedInvestorId)]);
    }
    setForm((s) => {
      // A title the rows suggested goes with the type that suggested it.
      const suggested = !titleTouched && s.title === lastAutoTitle.current;
      return { ...s, type: "follow_up", customType: "", title: suggested ? "" : s.title };
    });
  }

  function chooseKind(k: "client" | "lead") {
    if (k === forKind) return;
    setForKind(k);
    if (k === "lead") {
      // A lead has no account to transact on: the request types go, the task is a general one,
      // unless the firm takes a lead's requests too (lib/tasks/lead-requests).
      pickClient("", "");
      if (category !== "general" && !leadRequests) changeCategory("general");
    } else {
      setForm((s) => ({ ...s, relatedLeadId: "", relatedLeadName: "" }));
    }
  }

  function pickClient(id: string, name: string) {
    void loadMembers(id, name);
    setForm((s) => ({ ...s, relatedInvestorId: id, relatedInvestorName: name }));
  }

  /** The client and their family, for the table's Member column. Rows for
   *  someone no longer in the list move to the client. */
  async function loadMembers(id: string, name: string): Promise<FamilyMember[]> {
    let list: FamilyMember[] = id ? [{ id, name, role: "", isSelf: true }] : [];
    if (id) {
      try {
        const r = await fetch(`/api/investors/${id}/family-members`);
        if (r.ok) {
          const j = await r.json();
          if (Array.isArray(j.members) && j.members.length) list = j.members;
        }
      } catch {
        /* the client alone still works */
      }
    }
    setMembers(list);
    const ids = new Set(list.map((m) => m.id));
    setLines((ls) =>
      ls.map((l) => {
        if (ids.has(l.investorId)) return l;
        // Another client's scheme and folio do not carry over to this one.
        const theirs = l.investorId ? clearedHeld(l.requestKey) : {};
        return { ...l, investorId: id, ...theirs, preferredBank: "" };
      }),
    );
    return list;
  }

  // Table mode starts with one empty row.
  useEffect(() => {
    if (reqMode && lines.length === 0) setLines([emptyLine(form.relatedInvestorId)]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reqMode]);

  // Table mode: the suggested title and sub-tasks follow the rows — until the
  // user types a title or edits the list themselves.
  const lineSig = lines.map((l) => `${l.investorId}:${l.requestKey}:${l.mode}`).join("|");
  useEffect(() => {
    if (!reqMode) return;
    const picked = lines.filter((l) => l.requestKey).map((l) => ({ investorId: l.investorId, requestKey: l.requestKey, mode: l.mode || undefined }));
    const title = titleForLines(picked, whoName);
    setForm((s) => {
      if (titleTouched || (s.title.trim() && s.title !== lastAutoTitle.current)) return s;
      lastAutoTitle.current = title;
      return { ...s, title };
    });
    if (checklist.length === 0 || autoChecklistKey) {
      const items = manualSubTasks ? [] : checklistForLines(picked, { redemptionRoute });
      setChecklist(items.map((text) => ({ id: crypto.randomUUID(), text, done: false })));
      setAutoChecklistKey(items.length ? "table" : null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineSig, whoName, reqMode, redemptionRoute]);

  const backHref = fromProposal ? `/dashboard/proposals/${fromProposal}` : backToClient ? `/dashboard/investors/${backToClient}` : "/dashboard/tasks";

  async function save() {
    if (!form.title.trim()) {
      setErr("Title is required.");
      return;
    }
    if (form.type === "custom" && !form.customType.trim()) {
      setErr("Enter a name for the custom task type.");
      return;
    }
    // "For lead" with nothing picked would save a task that names nobody.
    if (forKind === "lead" && !form.relatedLeadId) {
      setErr("Pick the lead from the search list, or switch to Client.");
      return;
    }
    const table = reqMode
      ? tableLinesOf(
          lines,
          { clientId: form.relatedInvestorId, clientName: whoName, lead: forKind === "lead", members },
          { sipStartDate, bankChoice, redemptionRoute, platform: platformOn || transactThrough },
        )
      : null;
    if (table && "error" in table) {
      setErr(table.error);
      return;
    }
    const picked = form.reminder === "custom" ? customReminder(form.reminderAt) : null;
    if (picked && "error" in picked) {
      setErr(picked.error);
      return;
    }
    setBusy(true);
    setErr(null);
    // From now, an untouched due time counts from the moment of saving, as the entry does.
    const due = fromNow && !entryTouched.current && !dueTouched.current ? addMinutesInput(istMinuteInput(), DUE_AFTER_MINUTES) : form.dueDate;
    try {
      const payload: any = {
        title: form.title,
        description: form.description || undefined,
        type: form.type === "custom" ? form.customType.trim() : form.type,
        priority: form.priority,
        // Untouched, the server stamps the real moment of entry.
        entryAt: form.entryDate && (fromNow ? entryTouched.current : form.entryDate !== entryDefault) ? fromIstInput(form.entryDate) ?? undefined : undefined,
        dueAt: fromIstInput(due) ?? undefined,
        assigneeId: form.assigneeId || undefined,
        ownerId: ownerOn && form.ownerId ? form.ownerId : undefined,
        // The assignee is already on the task, however they got into this list.
        collaboratorIds: form.collaboratorIds.filter((id) => id !== assignee),
        remarks: form.remarks || undefined,
        requiresApproval: form.requiresApproval || undefined,
      };
      // Reminder — the time picked, or one worked out from the due date.
      const dueInstant = fromIstInput(due);
      if (picked) {
        payload.remindAt = picked.at;
      } else if (form.reminder !== "none" && dueInstant) {
        const offsetMin: Record<string, number> = { at_due: 0, "1h": 60, "3h": 180, "1d": 1440, "2d": 2880, "1w": 10080 };
        payload.remindAt = reminderInstant(dueInstant, offsetMin[form.reminder] ?? 0).toISOString();
      }
      const cleanChecklist = checklist
        .map((c) => ({
          id: c.id.slice(0, 64), text: c.text.trim(), done: false,
          ...(c.assigneeId ? { assigneeId: c.assigneeId } : {}),
          ...(c.actionDate ? { actionDate: c.actionDate } : {}),
        }))
        .filter((c) => c.text.length > 0);
      if (cleanChecklist.length > 0) payload.checklist = cleanChecklist;
      // The template applied — recorded on the task (meta.templateId) so the
      // template's SOPs show in the task's "How we do this".
      if (templateId) payload.templateId = templateId;
      if (fromProposal) payload.proposalId = fromProposal;
      if (form.recurrence) {
        payload.recurrence = form.recurrence;
        if (form.recurrenceUntil) payload.recurrenceUntil = form.recurrenceUntil;
      }
      // The request table: the task's type, total and mode come from its rows.
      if (table && "lines" in table) {
        payload.type = taskTypeForLines(table.lines);
        const total = totalOfLines(table.lines);
        if (total != null) payload.boValue = total;
        const channel = channelOfLines(table.lines);
        if (channel) payload.boChannel = channel;
        payload.request = { lines: table.lines };
      }
      if (form.relatedInvestorId) payload.relatedInvestorId = form.relatedInvestorId;
      if (form.relatedLeadId) payload.relatedLeadId = form.relatedLeadId;
      if (form.relatedMeetingId) payload.relatedMeetingId = form.relatedMeetingId;

      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const j = await res.json();
      if (!res.ok) {
        setErr(j.error ?? `Save failed (${res.status})`);
        return;
      }
      // Say what happened to the Business entry a financial request books.
      if (Array.isArray(j.businessEntryIds) && j.businessEntryIds.length > 1) {
        const then = j.businessStaysDraft ? "confirm them in Business Entries" : "confirmed when the task is completed";
        notify.success(`Booked ${j.businessEntryIds.length} Business entries as drafts (one per client) — ${then}.`, "Task created");
      } else if (j.businessEntryId) {
        const then = j.businessStaysDraft ? "confirm it in Business Entries" : "it is confirmed when the task is completed";
        notify.success(`Booked in Business entries as a draft — ${then}.`, "Task created");
      } else if (j.businessNotBooked === "not_allowed") {
        notify.warning("Task created, but your role cannot book Business entries — ask Operations to add it.", "Not booked");
      }
      // The files picked on the form go up now that the task exists.
      if (files.length && typeof j.id === "string") {
        setUploadNote(`Uploading ${files.length} ${files.length === 1 ? "file" : "files"}…`);
        const up = await uploadTaskFiles(j.id, files);
        if (up.failed.length) {
          notify.warning(
            `${up.uploaded.length} of ${files.length} files attached. Not attached: ${up.failed.map((f) => `${f.file.name} (${f.error})`).join(", ")} — add them from the task's Attachments.`,
            "Task created",
          );
        } else {
          notify.success(`${up.uploaded.length} ${up.uploaded.length === 1 ? "file" : "files"} attached.`, "Task created");
        }
      }
      router.push(backHref);
    } finally {
      setBusy(false);
    }
  }

  const advancedTouched =
    !!form.description.trim() ||
    (category === "general" && form.type !== "follow_up") ||
    form.reminder !== "none" ||
    form.requiresApproval ||
    !!form.recurrence ||
    !!form.relatedMeetingId ||
    checklist.length > 0;
  const showMore = moreOpen || advancedTouched;

  const titleField = (
    <label className="block">
      <div className="text-xs font-medium mb-1">
        What needs doing <span className="text-rose-600">*</span>
      </div>
      <input
        value={form.title}
        onChange={(e) => {
          setTitleTouched(true);
          set("title", e.target.value);
        }}
        placeholder="e.g. Call Ramesh about the SIP top-up"
        className="input-base text-base py-2.5"
      />
    </label>
  );

  const DUE_CHIPS: [string, number][] = [
    ["Today", 0],
    ["Tomorrow", 1],
    ["3 days", 3],
    ["1 week", 7],
  ];
  const PRIORITIES: [string, string, string][] = [
    ["low", "Low", "data-[on=true]:bg-slate-600 data-[on=true]:text-white"],
    ["normal", "Normal", "data-[on=true]:bg-primary data-[on=true]:text-primary-foreground"],
    ["high", "High", "data-[on=true]:bg-amber-500 data-[on=true]:text-white"],
    ["urgent", "Urgent", "data-[on=true]:bg-rose-600 data-[on=true]:text-white"],
  ];

  return (
    <div
      className={`space-y-4 mx-auto ${reqMode ? "max-w-6xl" : "max-w-3xl"}`}
      onKeyDown={(e) => {
        // Ctrl/Cmd+Enter saves from anywhere in the form.
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !busy && form.title.trim()) {
          e.preventDefault();
          void save();
        }
      }}
    >
      <Link
        href={backHref}
        className="text-sm text-muted-foreground hover:underline hover:text-foreground flex items-center gap-1"
      >
        <ChevronLeft className="size-4" /> {fromProposal ? "Back to proposal" : backToClient ? "Back to client" : "Back to tasks"}
      </Link>

      <PageHeaderCard title={<><ListChecks className="size-6 text-muted-foreground" /> New task</>} />

      {/* Templates up front, as one-click chips: a template fills the title,
          type, priority, due date and checklist. The picker used to be a small
          dropdown that rendered nothing at all for a firm with no templates,
          so nobody learned the feature existed. */}
      {templatesLoaded &&
        (templates.length > 0 ? (
          <div className="card-surface p-3 flex flex-wrap items-center gap-2" role="group" aria-label="Start from a template">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <LayoutTemplate className="size-3.5" /> Start from a template
            </span>
            {templates.slice(0, 8).map((t) => {
              const on = templateId === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => applyTemplate(on ? "" : t.id)}
                  className={`inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors ${
                    on ? "border-primary/30 bg-primary/10 text-primary" : "border-border bg-card text-foreground/80 hover:bg-secondary"
                  }`}
                >
                  {t.name}
                </button>
              );
            })}
            {templates.length > 8 && (
              <SelectField
                value={templates.slice(8).some((t) => t.id === templateId) ? templateId : ""}
                onChange={(e) => applyTemplate(e.target.value)}
                size="sm"
                className="w-48"
                aria-label="More templates"
              >
                <option value="">More templates…</option>
                {templates.slice(8).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </SelectField>
            )}
          </div>
        ) : (
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <LayoutTemplate className="size-3.5" /> No task templates yet.
            <Link href="/dashboard/settings/task-templates" className="text-brand-cyan-deep hover:underline">
              Set them up in Settings → Task templates
            </Link>
            to start common tasks in one click.
          </p>
        ))}

      {filling && <p role="status" className="text-sm text-muted-foreground">Filling in from the proposal…</p>}
      {/* ── The three facts that make a task: what, for whom, by when. ── */}
      <div className="card-surface p-5 space-y-4">
        <div>
          <div className="text-xs font-medium mb-1">This task is for</div>
          <div className="inline-flex gap-1 rounded-lg border border-border bg-secondary/40 p-1" role="radiogroup" aria-label="This task is for">
            {([["client", "Client", Users], ["lead", "Lead", Sparkles]] as const).map(([k, label, Icon]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={forKind === k}
                onClick={() => chooseKind(k)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                  forKind === k ? "bg-card shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="size-3.5" /> {label}
              </button>
            ))}
          </div>
        </div>

        {forKind === "client" ? (
          <div className="block">
            <div className="text-xs font-medium mb-1">
              For client{" "}
              {category === "general" ? (
                <span className="ml-1 text-2xs text-muted-foreground font-normal">· optional</span>
              ) : (
                <span className="text-rose-600">*</span>
              )}
            </div>
            <InvestorLookup
              value={form.relatedInvestorId || null}
              displayName={form.relatedInvestorName || null}
              onSelect={pickClient}
              onClear={() => pickClient("", "")}
              placeholder="Search clients by name, PAN or phone…"
            />
          </div>
        ) : (
          <RelatedSearch
            label="For lead"
            icon={Sparkles}
            placeholder="Search leads by name or phone…"
            pickedId={form.relatedLeadId}
            pickedLabel={form.relatedLeadName}
            searchFn={searchLeads}
            onPick={(id, label) => setForm((s) => ({ ...s, relatedLeadId: id, relatedLeadName: label }))}
            onClear={() => setForm((s) => ({ ...s, relatedLeadId: "", relatedLeadName: "" }))}
          />
        )}

        {!assignToLayout && titleField}

        <div className="space-y-3">
          <TaskTypeChips category={category} onCategory={changeCategory} generalOnly={forKind === "lead" && !leadRequests} equity={equityOn} />
          {leftOut && <p className="text-xs text-warning">{leftOut}</p>}
          {category !== "general" && (
            <RequestTable
              lines={lines}
              members={members.length ? members : form.relatedInvestorId ? [{ id: form.relatedInvestorId, name: form.relatedInvestorName, role: "", isSelf: true }] : []}
              category={category}
              onChange={setLines}
              redemptionRoute={redemptionRoute}
              more={moreServices}
              sipStartDate={sipStartDate}
              bankChoice={bankChoice}
              platform={platformOn}
              ownList={ownList}
              extraFinancial={extraMoney}
              trimFinancial={trimMoney}
              transactThrough={transactThrough}
              rowStatuses={rowStatuses}
              serviceStatus={serviceStatus}
              forLead={forKind === "lead"}
              sifRequests={sifRequests}
              sifSearch={sifSearch}
              transactionModes={transactionModes}
              noFinancialMode={noFinancialMode}
            />
          )}
        </div>

        {assignToLayout && titleField}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="block">
            <div className="text-xs font-medium mb-1">Entry date &amp; time</div>
            <DateTimeField
              value={form.entryDate}
              onChange={(e) => pickEntry(e.target.value)}
              typeableTime={fromNow}
              aria-label="Entry"
              className="w-full"
            />
            <div className="mt-1.5 text-2xs text-muted-foreground">When this task was entered. Now unless you change it.</div>
          </div>

          <div className="block">
            <div className="text-xs font-medium mb-1">Due date &amp; time</div>
            <DateTimeField
              value={form.dueDate}
              onChange={(e) => pickDue(e.target.value)}
              typeableTime={fromNow}
              aria-label="Due"
              className="w-full"
            />
            <div className="mt-1.5 flex flex-wrap gap-1">
              {DUE_CHIPS.map(([label, days]) => {
                // A chip moves the day and keeps the time already chosen.
                const v = `${istDayInput(days).slice(0, 10)}T${form.dueDate.slice(11, 16) || "10:00"}`;
                const on = form.dueDate === v;
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => pickDue(v)}
                    className={`rounded-full border px-2 py-0.5 text-2xs transition ${
                      on ? "bg-brand-cyan-light/50 border-brand-cyan/40 text-brand-cyan-deep font-medium" : "bg-card hover:bg-secondary"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {ownerOn && (
            <label className="block">
              <div className="text-xs font-medium mb-1">
                Task owner <span className="ml-1 text-2xs text-muted-foreground font-normal">· who the task is from; leave blank for yourself</span>
              </div>
              <RmSelector
                value={form.ownerId || null}
                onChange={(id) => set("ownerId", id ?? "")}
                placeholder="Me"
              />
            </label>
          )}

          <label className="block">
            <div className="text-xs font-medium mb-1">
              {assignToLayout ? "Assign To" : ownerOn ? "Assignee" : "Assign to"} <span className="ml-1 text-2xs text-muted-foreground font-normal">· leave blank for yourself</span>
            </div>
            <RmSelector
              value={form.assigneeId || null}
              onChange={(id) => set("assigneeId", id ?? "")}
              placeholder="Me"
            />
          </label>

          {/* Not a <label>: the picker holds several controls. */}
          <div className="block">
            <div className="text-xs font-medium mb-1">
              Collaborators <span className="ml-1 text-2xs text-muted-foreground font-normal">· optional, work on it too</span>
            </div>
            <TeamMultiSelect
              value={form.collaboratorIds.filter((id) => id !== assignee)}
              onChange={(ids) => setForm((s) => ({ ...s, collaboratorIds: ids }))}
              exclude={[assignee]}
              max={MAX_COLLABORATORS}
              placeholder="+ Add a collaborator"
            />
          </div>
        </div>

        <div className="block">
          <div className="text-xs font-medium mb-1">Priority</div>
          <div className="inline-flex rounded-lg border border-border bg-card p-0.5 gap-0.5" role="radiogroup" aria-label="Priority">
            {PRIORITIES.map(([value, label, onCls]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={form.priority === value}
                data-on={form.priority === value}
                onClick={() => set("priority", value)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition hover:bg-secondary ${onCls}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <TaskFilePicker files={files} onChange={setFiles} disabled={busy} />
      </div>

      {/* ── Everything else, behind one disclosure. ── */}
      <div className="card-surface">
        <button
          type="button"
          onClick={() => setMoreOpen((v) => !v)}
          aria-expanded={showMore}
          className="w-full flex items-center justify-between gap-3 px-5 py-3 text-sm hover:bg-secondary/40 rounded-lg"
        >
          <span className="flex items-center gap-2 font-medium">
            <SlidersHorizontal className="size-4 text-brand-cyan" /> More options
            <span className="text-2xs text-muted-foreground font-normal">
              · description, type, reminder, repeat, links, sub-tasks
            </span>
          </span>
          <ChevronDown className={`size-4 text-muted-foreground transition-transform ${showMore ? "rotate-180" : ""}`} />
        </button>

        {showMore && (
          <div className="px-5 pb-5 space-y-5 border-t border-border pt-4">
            <label className="block">
              <div className="text-xs font-medium mb-1">Description</div>
              <textarea
                value={form.description}
                onChange={(e) => set("description", e.target.value)}
                rows={3}
                placeholder="Context, what good looks like, links…"
                className="input-base"
              />
            </label>

            {/* General tasks only — financial and non-financial requests are
                chosen at the top of the form, where they bring their own fields. */}
            {category === "general" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <div className="text-xs font-medium mb-1">Kind of general task</div>
                <SelectField
                  value={form.type}
                  onChange={(e) => set("type", e.target.value)}
                  className="w-full"
                >
                  <option value="follow_up">Follow-up</option>
                  <option value="custom">Custom…</option>
                </SelectField>
                {form.type === "custom" && (
                  <input
                    value={form.customType}
                    onChange={(e) => set("customType", e.target.value)}
                    placeholder="Custom type name (e.g. Portfolio rebalance)"
                    autoFocus
                    className="mt-2 input-base"
                  />
                )}
              </label>
            </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0">
                <label className="block">
                  <div className="text-xs font-medium mb-1 flex items-center gap-1">
                    <Bell className="size-3.5 text-brand-cyan" /> Reminder
                  </div>
                  <SelectField
                    value={form.reminder}
                    onChange={(e) => set("reminder", e.target.value)}
                    className="w-full"
                  >
                    <option value="none">None</option>
                    <option value="at_due" disabled={!form.dueDate}>At the due time</option>
                    <option value="1h" disabled={!form.dueDate}>1 hour before</option>
                    <option value="3h" disabled={!form.dueDate}>3 hours before</option>
                    <option value="1d" disabled={!form.dueDate}>1 day before</option>
                    <option value="2d" disabled={!form.dueDate}>2 days before</option>
                    <option value="1w" disabled={!form.dueDate}>1 week before</option>
                    <option value="custom">Custom date &amp; time…</option>
                  </SelectField>
                </label>
                {form.reminder === "custom" && (
                  <DateTimeField
                    value={form.reminderAt}
                    onChange={(e) => set("reminderAt", e.target.value)}
                    min={istNowInput()}
                    aria-label="Reminder"
                    className="mt-2 w-full"
                  />
                )}
              </div>
              <label className="flex items-start gap-2 sm:pt-6 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.requiresApproval}
                  onChange={(e) => set("requiresApproval", e.target.checked)}
                  className="size-3.5 rounded mt-0.5"
                />
                <span className="text-xs">
                  <span className="font-medium flex items-center gap-1"><ShieldCheck className="size-3.5 text-brand-cyan" /> Needs my approval</span>
                  <span className="block text-2xs text-muted-foreground mt-0.5">
                    Assignee submits for sign-off instead of closing it.
                  </span>
                </span>
              </label>
            </div>

            <div className="rounded-lg border border-border bg-secondary/30 p-3">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!form.recurrence}
                  onChange={(e) => set("recurrence", e.target.checked ? "monthly" : "")}
                  className="size-3.5 rounded"
                />
                <span className="text-xs font-medium">Repeat this task</span>
                <span className="text-2xs text-muted-foreground">· the next one is created when this is completed</span>
              </label>
              {form.recurrence && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                  <label className="block">
                    <div className="text-xs font-medium mb-1">Every</div>
                    <SelectField
                      value={form.recurrence}
                      onChange={(e) => set("recurrence", e.target.value)}
                      className="w-full"
                    >
                      <option value="daily">Day</option>
                      <option value="weekly">Week</option>
                      <option value="monthly">Month</option>
                      <option value="quarterly">Quarter</option>
                      <option value="yearly">Year</option>
                    </SelectField>
                  </label>
                  <label className="block">
                    <div className="text-xs font-medium mb-1">Until <span className="text-2xs text-muted-foreground font-normal">· optional</span></div>
                    <DateField
                      value={form.recurrenceUntil}
                      onChange={(e) => set("recurrenceUntil", e.target.value)}
                      className="w-full"
                    />
                  </label>
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div className="text-xs font-medium">Also link to</div>
              <MeetingPicker
                forKind={forKind}
                forId={forId}
                pickedId={form.relatedMeetingId}
                pickedLabel={form.relatedMeetingLabel}
                onPick={(id, label) =>
                  setForm((s) => ({ ...s, relatedMeetingId: id, relatedMeetingLabel: label }))
                }
                onClear={() =>
                  setForm((s) => ({ ...s, relatedMeetingId: "", relatedMeetingLabel: "" }))
                }
              />
            </div>

            {checklist.length > 0 ? (
              <div className="rounded-lg border border-border bg-secondary/30 p-3 space-y-2">
                <div className="flex items-center gap-2">
                  <ListChecks className="size-3.5 text-brand-cyan" />
                  <span className="text-xs font-medium">Sub-tasks</span>
                  <span className="inline-flex items-center rounded-full bg-brand-cyan-light/60 text-brand-cyan-deep text-2xs font-medium px-2 py-0.5">
                    {checklist.length}
                  </span>
                </div>
                {checklist.map((c, i) => (
                  <div key={c.id} className="flex flex-wrap items-center gap-2 xl:flex-nowrap">
                    <input
                      value={c.text}
                      onChange={(e) =>
                        setChecklist((list) =>
                          list.map((x, j) => (j === i ? { ...x, text: e.target.value } : x))
                        )
                      }
                      placeholder="Sub-task…"
                      aria-label={`Sub-task ${i + 1}`}
                      className="input-base min-w-0 w-full xl:w-auto xl:flex-1"
                    />
                    <RmSelector
                      value={c.assigneeId ?? null}
                      onChange={(v) =>
                        setChecklist((list) => list.map((x, j) => (j === i ? { ...x, assigneeId: v } : x)))
                      }
                      placeholder="Assign to…"
                      className="min-w-0 flex-1 xl:w-48 xl:flex-none"
                    />
                    <DateField
                      value={c.actionDate ?? ""}
                      onChange={(e) =>
                        setChecklist((list) => list.map((x, j) => (j === i ? { ...x, actionDate: e.target.value } : x)))
                      }
                      aria-label={`Sub-task ${i + 1} due date`}
                      placeholder="Due date"
                      className="w-40 shrink-0"
                    />
                    <button
                      type="button"
                      onClick={() => setChecklist((list) => list.filter((_, j) => j !== i))}
                      className="btn-icon"
                      title="Remove sub-task"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setChecklist((list) => [
                      ...list,
                      { id: crypto.randomUUID(), text: "", done: false },
                    ])
                  }
                  className="btn-secondary text-xs"
                >
                  <Plus className="size-3.5" /> Add sub-task
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() =>
                  setChecklist([{ id: crypto.randomUUID(), text: "", done: false }])
                }
                className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
              >
                <Plus className="size-3.5" /> Add sub-tasks
              </button>
            )}
          </div>
        )}
      </div>

      {err && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 text-destructive text-sm px-3 py-2">
          {err}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-2xs text-muted-foreground hidden sm:inline">Ctrl + Enter to save</span>
        <div className="flex gap-2 ml-auto">
          <Link href={backHref} className="btn-secondary">
            Cancel
          </Link>
          <button
            type="button"
            onClick={save}
            disabled={busy || filling || !form.title.trim()}
            className="btn-primary"
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
            {busy ? uploadNote ?? "Saving…" : "Create task"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─────────────── Generic search-then-pick row ─────────────── */

/** Leads by name or phone, for the "For lead" picker. */
async function searchLeads(q: string): Promise<Array<{ id: string; label: string; sub?: string }>> {
  const r = await fetch(`/api/search?q=${encodeURIComponent(q)}&modules=leads&limit=20`);
  const j = await r.json();
  return (j.leads ?? []).map((l: any) => ({
    id: l.id,
    label: l.name,
    sub: `${l.stage ?? "—"} · ${l.source ?? "—"}`,
  }));
}

function RelatedSearch({
  label,
  icon: Icon,
  placeholder,
  pickedId,
  pickedLabel,
  searchFn,
  onPick,
  onClear,
}: {
  label: string;
  icon: any;
  placeholder: string;
  pickedId: string;
  pickedLabel: string;
  searchFn: (q: string) => Promise<Array<{ id: string; label: string; sub?: string }>>;
  onPick: (id: string, label: string) => void;
  onClear: () => void;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Array<{ id: string; label: string; sub?: string }>>([]);
  /** The words the results are for — so "No lead found" never shows mid-typing. */
  const [searched, setSearched] = useState("");

  useEffect(() => {
    if (pickedId || q.trim().length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      setResults(await searchFn(q));
      setSearched(q);
    }, 220);
    return () => clearTimeout(t);
  }, [q, pickedId, searchFn]);

  if (pickedId) {
    return (
      <div>
        <div className="text-xs font-medium mb-1">{label}</div>
        <div className="flex items-center gap-2">
          <div className="flex-1 flex items-center gap-2 rounded-lg border border-brand-cyan/40 bg-brand-cyan-light/40 px-3 py-2">
            <Icon className="size-3.5 text-brand-cyan-deep flex-shrink-0" />
            <span className="font-medium text-sm truncate">{pickedLabel}</span>
          </div>
          <button type="button" onClick={onClear} className="btn-icon" title="Clear">
            <X className="size-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="text-xs font-medium mb-1">{label}</div>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={placeholder}
          className="input-base pl-9"
        />
        {results.length > 0 && (
          <div className="absolute left-0 right-0 mt-1 z-30 card-elevated max-h-56 overflow-y-auto scrollbar-thin">
            <ul className="py-1">
              {results.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onPick(r.id, r.label);
                      setQ("");
                      setResults([]);
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-brand-cyan-light/40"
                  >
                    <div className="font-semibold text-sm truncate">{r.label}</div>
                    {r.sub && (
                      <div className="text-2xs text-muted-foreground truncate">{r.sub}</div>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {q.trim().length >= 2 && searched === q && results.length === 0 && (
        <p role="status" className="mt-1 text-xs text-muted-foreground">No lead found. If they are already a client, switch to Client; otherwise add them under Leads first.</p>
      )}
    </div>
  );
}

/* ─────────────── Meeting picker (the chosen client's or lead's) ─────────────── */

type PickableMeeting = {
  id: string;
  meeting_date: string;
  status: string;
  category: string | null;
  subject: string | null;
  investor_id: string | null;
  lead_id: string | null;
  investor_name: string | null;
};

function MeetingPicker({
  forKind,
  forId,
  pickedId,
  pickedLabel,
  onPick,
  onClear,
}: {
  forKind: "client" | "lead";
  /** The client or lead chosen at the top; blank until one is. */
  forId: string;
  pickedId: string;
  pickedLabel: string;
  onPick: (id: string, label: string) => void;
  onClear: () => void;
}) {
  // null while loading. Newest first, as the list API returns them.
  const [meetings, setMeetings] = useState<PickableMeeting[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!forId) return;
    let gone = false;
    setMeetings(null);
    setFailed(false);
    (async () => {
      try {
        const r = await fetch(`/api/review-meetings?${forKind === "client" ? "withClient" : "withLead"}=${forId}&held=1`);
        if (!r.ok) throw new Error();
        const j = await r.json();
        if (!gone) setMeetings(j.meetings ?? []);
      } catch {
        if (!gone) setFailed(true);
      }
    })();
    return () => {
      gone = true;
    };
  }, [forKind, forId]);

  /** "12 Dec 2026 · Portfolio review", saying when it is not marked completed, or is someone else's. */
  function labelOf(m: PickableMeeting): string {
    const theirs = (forKind === "client" ? m.investor_id : m.lead_id) === forId;
    return [
      formatDate(m.meeting_date),
      m.subject || humanise(m.category ?? "meeting"),
      m.status === "completed" ? null : humanise(m.status),
      theirs || !m.investor_name ? null : `with ${m.investor_name}`,
    ]
      .filter(Boolean)
      .join(" · ");
  }

  if (pickedId) {
    return (
      <div>
        <div className="text-xs font-medium mb-1">Related meeting</div>
        <div className="flex items-center gap-2">
          <div className="flex-1 flex items-center gap-2 rounded-lg border border-brand-cyan/40 bg-brand-cyan-light/40 px-3 py-2">
            <Calendar className="size-3.5 text-brand-cyan-deep flex-shrink-0" />
            <span className="font-medium text-sm truncate">{pickedLabel}</span>
          </div>
          <button type="button" onClick={onClear} className="btn-icon" title="Clear">
            <X className="size-3.5" />
          </button>
        </div>
      </div>
    );
  }

  const note = !forId
    ? `Choose the ${forKind} above to see their meetings.`
    : failed
      ? "The meetings could not be loaded."
      : meetings === null
        ? "Loading meetings…"
        : meetings.length === 0
          ? `No meetings held with this ${forKind} yet.`
          : null;
  if (note || !meetings) {
    return (
      <div>
        <div className="text-xs font-medium mb-1">Related meeting</div>
        <p role="status" className="text-xs text-muted-foreground">{note}</p>
      </div>
    );
  }

  return (
    <label className="block">
      <div className="text-xs font-medium mb-1">Related meeting</div>
      <SelectField
        value=""
        placeholder="Pick a meeting (optional)"
        onChange={(e) => {
          const m = meetings.find((x) => x.id === e.target.value);
          if (m) onPick(m.id, labelOf(m));
        }}
        className="w-full"
      >
        <option value="">Pick a meeting (optional)</option>
        {meetings.map((m) => (
          <option key={m.id} value={m.id}>
            {labelOf(m)}
          </option>
        ))}
      </SelectField>
    </label>
  );
}
