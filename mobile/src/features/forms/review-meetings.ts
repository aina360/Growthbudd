/**
 * Review-meeting create form — field-for-field parity with the web
 * ScheduleMeetingForm (/dashboard/review-meetings/new). Same Client|Lead
 * subject toggle, same meeting-type / mode / duration / status / RM fields, same
 * date+time → ISO meetingDate combine, same POST body to /api/review-meetings.
 * (The web also offers Other; this form does not.)
 *
 * Web nuance preserved:
 *  - The subject picker swaps by `subjectKind`. Exactly one of investorId /
 *    leadId is sent (the API enforces the XOR).
 *  - meetingType is derived from category via TYPE_FOR_CATEGORY.
 *  - The web pushes to the review-meetings LIST after create → no detail redirect.
 */

import type { FormSpec } from "./types";
import { istToIso } from "../../components/form/due";
import { clientNameById, leadNameById, presetName } from "./pickers";
import { MEETING_INITIAL_STATUS_CHOICES, statusOptions } from "../meetings/status-choices";
import { jitsiLink, isJitsiLink } from "../meetings/video-link";
import { firmFlag } from "../investors/firm-flags";

// 15-minute time slots across the day, labelled 12-hour (mirrors TIME_SLOTS).
const TIME_SLOTS: Array<{ value: string; label: string }> = (() => {
  const out: Array<{ value: string; label: string }> = [];
  for (let h = 0; h < 24; h++) {
    for (const m of [0, 15, 30, 45]) {
      const hh = String(h).padStart(2, "0");
      const mm = String(m).padStart(2, "0");
      const ampm = h < 12 ? "AM" : "PM";
      const h12 = h % 12 === 0 ? 12 : h % 12;
      out.push({ value: `${hh}:${mm}`, label: `${h12}:${mm} ${ampm}` });
    }
  }
  return out;
})();

const TYPE_FOR_CATEGORY: Record<string, string> = {
  new: "new_investment_discussion",
  review: "portfolio_review",
  follow_up: "follow_up_call",
};

// Tomorrow at 11:00, skipping weekends (mirrors defaultDateTimeParts).
function defaultDateTimeParts(): { day: string; time: string } {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  if (d.getDay() === 6) d.setDate(d.getDate() + 2);
  else if (d.getDay() === 0) d.setDate(d.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  return { day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: "11:00" };
}

/** A firm with `noFollowUpMeeting` (We Care) has no Follow-up Meeting type (web lib/review-meetings/type-choices). */
function categoryOptions() {
  const noFollowUp = firmFlag("noFollowUpMeeting");
  return [
    { value: "new", label: "New Meeting" },
    { value: "review", label: "Review Meeting" },
    { value: "follow_up", label: "Follow-up Meeting" },
  ].filter((o) => !(noFollowUp && o.value === "follow_up"));
}

/** The type the form starts on; where the one asked for is not offered, a lead gets New Meeting. */
function startCategory(asked: string | undefined, forLead: boolean): string {
  if (categoryOptions().some((o) => o.value === asked)) return asked!;
  return asked === "follow_up" && forLead ? "new" : "review";
}

export const reviewMeetingForm: FormSpec = {
  title: "Schedule review meeting",
  endpoint: "/api/review-meetings",
  submitLabel: "Schedule meeting",
  // The meetings list is ["meetings", …]; the meeting also lands on the calendar and in a reminder task.
  invalidate: ["meetings", "calendar", "tasks", "task-kpis", "command-center"],

  initial: (params) => {
    const def = defaultDateTimeParts();
    return {
      subjectKind: params.leadId ? "lead" : "client",
      investorId: params.investorId ?? "",
      leadId: params.leadId ?? "",
      // Opened from the client's / lead's page: show the name, not "Selected".
      _investorName: presetName(params, "investorId"),
      _leadName: presetName(params, "leadId"),
      subject: "",
      category: startCategory(params.category, !!params.leadId),
      meetingDay: def.day,
      meetingTime: def.time,
      durationMinutes: "30",
      meetingMode: "online",
      locationOrLink: "",
      discussionPoints: "",
      rmId: "",
      coAttendeeIds: [],
      status: "scheduled",
      _videoLink: false,
      _videoLinkUrl: "",
    };
  },

  // Only the chosen subject's picker shows (web: the Client / Lead tabs).
  // "Generate video link" puts a Jitsi
  // room in Location / link and sets the mode to Online; switched off, the
  // generated link goes again (a link typed over it stays).
  derive: (v) => {
    const out: Record<string, any> = {};
    if (v._videoLink && !v._videoLinkUrl) {
      const link = jitsiLink();
      Object.assign(out, { _videoLinkUrl: link, locationOrLink: link, meetingMode: "online" });
    } else if (!v._videoLink && v._videoLinkUrl) {
      out._videoLinkUrl = "";
      if (v.locationOrLink === v._videoLinkUrl && isJitsiLink(v.locationOrLink)) out.locationOrLink = "";
    }
    return Object.keys(out).length ? out : null;
  },

  validate: (v) => {
    const e: Record<string, string> = {};
    if (!v.meetingDay) e.meetingDay = "Date is required";
    if (!v.meetingTime) e.meetingTime = "Time is required";
    if (v.subjectKind === "client" && !v.investorId) e.investorId = "Pick a client";
    else if (v.subjectKind === "lead" && !v.leadId) e.leadId = "Pick a lead";
    return Object.keys(e).length ? e : null;
  },

  sections: [
    {
      title: "Meeting details",
      fields: [
        { key: "subject", label: "Subject" },
        {
          key: "subjectKind",
          label: "Who is the meeting with?",
          type: "select",
          options: [
            { value: "client", label: "Client" },
            { value: "lead", label: "Lead" },
          ],
        },
        {
          key: "investorId",
          label: "Client",
          type: "typeahead",
          searchEndpoint: "/api/search",
          searchEnvelope: "investors",
          searchLabel: (i) => i.name,
          searchSublabel: (i) => [i.pan_display, i.segment_tag].filter(Boolean).join(" · "),
          searchDisplayKey: "_investorName",
          searchInitialLabel: clientNameById,
          placeholder: "Search a client by name or PAN…",
          visibleIf: (v) => v.subjectKind === "client",
        },
        {
          key: "leadId",
          label: "Lead",
          type: "typeahead",
          searchEndpoint: "/api/search",
          searchEnvelope: "leads",
          searchLabel: (l) => l.name,
          searchSublabel: (l) => [l.phone, l.stage ? String(l.stage).replace(/_/g, " ") : ""].filter(Boolean).join(" · "),
          searchDisplayKey: "_leadName",
          searchInitialLabel: leadNameById,
          placeholder: "Search a lead by name or phone…",
          visibleIf: (v) => v.subjectKind === "lead",
        },
        {
          key: "category",
          label: "Meeting type",
          type: "select",
          options: () => categoryOptions(),
        },
        {
          key: "meetingMode",
          label: "Mode",
          type: "select",
          options: [
            { value: "office", label: "Office" },
            { value: "client_place", label: "Client Place" },
            { value: "online", label: "Online" },
            { value: "phone", label: "Phone" },
          ],
        },
        // Quick chips (Today 5 pm / Tomorrow 10 am) set the day AND the time slot.
        { key: "meetingDay", label: "Date", type: "date", timeKey: "meetingTime" },
        { key: "meetingTime", label: "Time", type: "select", options: TIME_SLOTS },
        { key: "durationMinutes", label: "Duration (minutes)", type: "number" },
        {
          // Scheduled, or a meeting already over: Completed / Cancelled is a
          // record — no reminder, client confirmation or clash check (CRM 2026-12-02).
          key: "status",
          label: "Initial status",
          type: "select",
          options: statusOptions(MEETING_INITIAL_STATUS_CHOICES).map(([value, label]) => ({ value, label })),
        },
        {
          key: "rmId",
          label: "Assigned RM",
          type: "lookup",
          lookupEndpoint: "/api/employees?role=rm",
          lookupEnvelope: "rows",
          lookupLabel: (e) => `${e.name ?? "—"}${Array.isArray(e.roles) && e.roles.length ? ` · ${e.roles[0]}` : ""}`,
          placeholder: "Use the client's RM",
          clearable: true,
        },
        {
          // A joint meeting (CRM 2026-10-01): colleagues alongside the RM — each is
          // saved as a team attendee and told; the meeting shows in their meetings.
          key: "coAttendeeIds",
          label: "Colleagues joining (optional)",
          type: "multiselect",
          lookupEndpoint: "/api/review-meetings/team",
          lookupEnvelope: "team",
          lookupLabel: (u) => u.name ?? "—",
          lookupFilter: (u, form) => u.id !== form.rmId,
          help: "Up to 10.",
        },
        // The web's "Generate link": a ready Jitsi room, and the mode becomes Online.
        { key: "_videoLink", label: "Generate video link", type: "switch" },
        { key: "locationOrLink", label: "Location / link" },
        { key: "discussionPoints", label: "Discussion points (agenda)", type: "textarea" },
      ],
    },
  ],

  buildBody: (form) => {
    const body: Record<string, any> = {
      subject: form.subject || undefined,
      category: form.category,
      meetingType: TYPE_FOR_CATEGORY[form.category] ?? "portfolio_review",
      // The slot is India time, whatever zone the phone is set to.
      meetingDate: istToIso(`${form.meetingDay}T${form.meetingTime || "11:00"}`),
      durationMinutes: parseInt(form.durationMinutes, 10) || 30,
      meetingMode: form.meetingMode,
      locationOrLink: form.locationOrLink || undefined,
      discussionPoints: form.discussionPoints || undefined,
      rmId: form.rmId || undefined,
      coAttendeeIds: Array.isArray(form.coAttendeeIds) && form.coAttendeeIds.length ? form.coAttendeeIds.slice(0, 10) : undefined,
      status: form.status,
    };
    if (form.subjectKind === "lead") body.leadId = form.leadId;
    else body.investorId = form.investorId;
    return body;
  },

  redirect: () => null,
};
