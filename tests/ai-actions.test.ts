/**
 * The assistant prepares work for approval — reading the instruction (pure).
 * Nothing here touches a database: these are the rules that decide whether a
 * message is an instruction at all, and what day, time, title and clients it
 * means. The card shows all of it to the user before anything is created.
 */

import { describe, it, expect, vi } from "vitest";

vi.mock("@/db/client", () => ({
  withTenant: async () => { throw new Error("no db in unit test"); },
  withSystem: async () => { throw new Error("no db in unit test"); },
  db: {},
  pool: {},
}));

import {
  assigneePhrase,
  bulkFilter,
  detectActionIntent,
  istToIso,
  localDateTime,
  meetingDuration,
  meetingMode,
  meetingType,
  nameWords,
  parsePriority,
  parseWhen,
  taskTitle,
} from "@/lib/ai/assistant/action-parse";
import { TaskPayload, TasksPayload, MeetingPayload, actionFence } from "@/lib/ai/assistant/action-types";
import { classifyScope } from "@/lib/ai/assistant/scope";
import { isHowToQuestion } from "@/lib/ai/assistant/howto";

// Wednesday 16 Dec 2026, 10:00 in India.
const NOW = new Date("2026-12-16T04:30:00Z");

describe("is it an instruction?", () => {
  it("recognises tasks, in English and Hinglish", () => {
    for (const q of [
      "create a task to call Ramesh Patel tomorrow at 11",
      "remind me to send the CAS statement to Priya on Friday",
      "add a follow up for Suresh Shah next week",
      "Ramesh ko kal call karne ka task bana do",
      "follow up with Anita Desai tomorrow",
      "call Ramesh tomorrow at 4 pm",
      "can you create a reminder for KYC of Mehul Joshi?",
      "create a call task for all dormant clients",
      "schedule a call with Ramesh at 4",
      "create a task to review Ramesh's portfolio",
    ]) expect(detectActionIntent(q), q).toBe("task");
  });

  it("recognises meetings", () => {
    for (const q of [
      "schedule a review meeting with Ramesh Patel on Friday 4pm",
      "book an appointment with Priya Shah tomorrow",
      "Ramesh ke saath kal 4 baje meeting fix karo",
      "set up an online meeting with Anita for 45 minutes on 20 Dec",
      "schedule a goal review with Priya Patel tomorrow at 4 pm",
      "Priya ka portfolio review kal fix karo",
    ]) expect(detectActionIntent(q), q).toBe("meeting");
  });

  it("leaves questions and reports alone", () => {
    for (const q of [
      "how many tasks are overdue?",
      "show my tasks for today",
      "list meetings this week",
      "how do I create a task?",
      "what meetings do I have tomorrow",
      "top 10 clients by AUM",
      "dormant clients",
      "kitne tasks pending hai",
      "draft a whatsapp birthday message for a client",
      "tasks due today",
      "reviews due this month",
      "how many reviews are pending?",
    ]) expect(detectActionIntent(q), q).toBeNull();
  });

  it("is in scope and is not mistaken for a how-to", () => {
    for (const q of ["remind me to call Ramesh tomorrow", "Ramesh ke saath kal meeting fix karo"]) {
      expect(classifyScope(q)).toBe("in_scope");
      expect(isHowToQuestion(q)).toBe(false);
    }
  });
});

describe("when", () => {
  it("reads relative days in India time", () => {
    expect(parseWhen("call him today", NOW).date).toBe("2026-12-16");
    expect(parseWhen("call him tomorrow", NOW).date).toBe("2026-12-17");
    expect(parseWhen("kal call karna", NOW).date).toBe("2026-12-17");
    expect(parseWhen("parso meeting", NOW).date).toBe("2026-12-18");
    expect(parseWhen("day after tomorrow", NOW).date).toBe("2026-12-18");
    expect(parseWhen("in 3 days", NOW).date).toBe("2026-12-19");
    expect(parseWhen("5 din baad", NOW).date).toBe("2026-12-21");
    expect(parseWhen("next week", NOW).date).toBe("2026-12-21"); // Monday
  });

  it("reads weekdays as the next one, never today", () => {
    expect(parseWhen("on friday", NOW).date).toBe("2026-12-18");
    expect(parseWhen("on wednesday", NOW).date).toBe("2026-12-23");
    expect(parseWhen("monday ko", NOW).date).toBe("2026-12-21");
  });

  it("reads explicit dates, rolling a past one to next year", () => {
    expect(parseWhen("on 20 Dec", NOW).date).toBe("2026-12-20");
    expect(parseWhen("on Dec 20th", NOW).date).toBe("2026-12-20");
    expect(parseWhen("on 5 jan", NOW).date).toBe("2027-01-05");
    expect(parseWhen("on 10/12", NOW).date).toBe("2027-12-10");
    expect(parseWhen("on 31 feb", NOW).date).toBeNull();
  });

  it("reads times only when they are clearly times", () => {
    expect(parseWhen("tomorrow at 11", NOW).time).toBe("11:00");
    expect(parseWhen("tomorrow at 4", NOW).time).toBe("16:00");
    expect(parseWhen("at 4 pm", NOW).time).toBe("16:00");
    expect(parseWhen("3:30 pm", NOW).time).toBe("15:30");
    expect(parseWhen("kal 4 baje", NOW).time).toBe("16:00");
    expect(parseWhen("kal subah 9 baje", NOW).time).toBe("09:00");
    expect(parseWhen("shaam ko", NOW).time).toBe("17:00");
    expect(parseWhen("top 10 clients", NOW).time).toBeNull();
    expect(parseWhen("in 3 days", NOW).time).toBeNull();
    expect(parseWhen("on 20 Dec", NOW).time).toBeNull();
  });

  it("fills a missing day or time, and converts India time to an instant", () => {
    expect(localDateTime({ date: null, time: null }, { addDays: 1, time: "10:00" }, NOW)).toBe("2026-12-17T10:00");
    expect(localDateTime({ date: "2026-12-20", time: "16:00" }, { addDays: 1, time: "10:00" }, NOW)).toBe("2026-12-20T16:00");
    expect(istToIso("2026-12-17T10:00")).toBe("2026-12-17T04:30:00.000Z");
  });
});

describe("the rest of the proposal", () => {
  it("titles a task from what it is about", () => {
    expect(taskTitle("call ramesh tomorrow", "Ramesh Patel")).toBe("Call Ramesh Patel");
    expect(taskTitle("kyc follow up for ramesh", "Ramesh Patel")).toBe("KYC follow-up — Ramesh Patel");
    expect(taskTitle("remind me to send the CAS statement tomorrow", null)).toBe("Send the CAS statement");
    expect(taskTitle("create a task", null)).toBe("Follow up");
    expect(taskTitle("remind me to send the CAS statement to Geeta Desai on 20 Dec, assign to Rajesh", "Geeta Desai")).toBe("Send the CAS statement — Geeta Desai");
    expect(taskTitle("create a task to call Hardik Mehta tomorrow at 11", "Hardik Mehta")).toBe("Call Hardik Mehta");
    expect(taskTitle("task to collect the signed form from Priya Patel on Friday", "Priya Patel")).toBe("Collect the signed form — Priya Patel");
  });

  it("reads priority, meeting type, mode and length", () => {
    expect(parsePriority("urgent call")).toBe("urgent");
    expect(parsePriority("important follow up")).toBe("high");
    expect(parsePriority("call him")).toBe("normal");
    expect(meetingType("goal review with ramesh")).toBe("goal_review");
    expect(meetingType("meeting with ramesh")).toBe("portfolio_review");
    expect(meetingMode("online meeting")).toBe("online");
    expect(meetingMode("visit at his home")).toBe("client_place");
    expect(meetingMode("meeting with ramesh")).toBe("office");
    expect(meetingDuration("for 45 minutes")).toBe(45);
    expect(meetingDuration("for 1 hour")).toBe(60);
    expect(meetingDuration("meeting")).toBe(30);
  });

  it("keeps only words that can be part of a name", () => {
    expect(nameWords("Create a task to call Ramesh Patel tomorrow at 11")).toEqual(["ramesh", "patel"]);
    expect(nameWords("Ramesh ko kal call karne ka task bana do")).toEqual(["ramesh"]);
    expect(nameWords("Mr. Suresh's KYC follow up", ["suresh"])).toEqual([]);
  });

  it("finds who to assign to", () => {
    expect(assigneePhrase("create a task to call Ramesh, assign to Priya")).toBe("Priya");
    expect(assigneePhrase("call Ramesh tomorrow and assign it to Priya Shah")).toBe("Priya Shah");
    expect(assigneePhrase("Priya ko assign karo")).toBe("Priya");
    expect(assigneePhrase("call Ramesh tomorrow")).toBeNull();
  });

  it("recognises a list of clients only with a filter or a top N", () => {
    expect(bulkFilter("create a call task for all dormant clients")).toEqual({ dormant: true });
    expect(bulkFilter("follow up task for my top 10 clients")).toEqual({ top: 10 });
    expect(bulkFilter("sab KYC pending HNI clients ko call ka task")).toEqual({ kycPending: true, segment: "HNI" });
    expect(bulkFilter("task for clients without nominee")).toEqual({ noNominee: true });
    expect(bulkFilter("create a task for all clients")).toBeNull();
    expect(bulkFilter("call client Ramesh Patel")).toBeNull();
  });
});

describe("what the user approves", () => {
  const id = "4f6c1c7e-2a55-4a83-9b8e-2a7f9d3f1a01";
  it("validates each kind", () => {
    expect(TaskPayload.safeParse({ title: "Call Ramesh", dueLocal: "2026-12-17T10:00", priority: "normal", assigneeId: id, investorId: null, investorName: null }).success).toBe(true);
    expect(TaskPayload.safeParse({ title: "x", dueLocal: "2026-12-17", priority: "normal", assigneeId: id, investorId: null, investorName: null }).success).toBe(false);
    expect(TasksPayload.safeParse({ title: "Call {client}", dueLocal: "2026-12-17T10:00", priority: "normal", assign: "rm", assigneeId: id, clients: [], label: "dormant clients", matched: 0 }).success).toBe(false);
    expect(MeetingPayload.safeParse({ investorId: id, investorName: "Ramesh", meetingType: "portfolio_review", meetingMode: "office", startLocal: "2026-12-17T11:00", durationMinutes: 30 }).success).toBe(true);
    expect(MeetingPayload.safeParse({ investorId: id, investorName: "Ramesh", meetingType: "portfolio_review", meetingMode: "office", startLocal: "2026-12-17T11:00", durationMinutes: 5 }).success).toBe(false);
  });

  it("is carried in the chat as a fenced card", () => {
    expect(actionFence(id)).toBe("```aina-action\n" + JSON.stringify({ id }) + "\n```");
  });
});
