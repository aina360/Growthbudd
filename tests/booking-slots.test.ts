import { describe, expect, it } from "vitest";
import { addDays, availableDays, isOffered, istDateOf, istMoment, weekdayOf, type Calendar, type SlotSettings } from "@/lib/booking/slots";
import { BookingSettingsPatch, DEFAULT_BOOKING_SETTINGS, weeklyHoursError } from "@/lib/booking/settings";
import { parseBookingSubmission } from "@/lib/booking/submission";
import { buildIcs } from "@/lib/booking/ics";

// 2027-01-04 is a Monday. 09:00 India time = 03:30 UTC.
const MON = "2027-01-04";
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);
const NOW = at(MON, "09:00");

const settings = (over: Partial<SlotSettings> = {}): SlotSettings => ({
  durationMinutes: 60,
  weeklyHours: { mon: [{ from: "10:00", to: "13:00" }] },
  bufferMinutes: 0,
  minNoticeHours: 0,
  maxDaysAhead: 0,
  ...over,
});
const calendar = (over: Partial<Calendar> = {}): Calendar => ({ busy: [], leave: [], holidays: [], ...over });
const times = (s: SlotSettings, c: Calendar, now = NOW) =>
  availableDays(s, c, now).flatMap((d) => d.slots.map((x) => `${d.date} ${new Date(Date.parse(x) + 330 * 60_000).toISOString().slice(11, 16)}`));

describe("India dates", () => {
  it("do not depend on the server's clock zone", () => {
    // 00:15 in India is still the previous day in UTC.
    expect(istDateOf(at("2027-01-05", "00:15"))).toBe("2027-01-05");
    expect(istDateOf(at("2027-01-04", "23:59"))).toBe("2027-01-04");
    expect(istMoment(MON, 600)).toBe(at(MON, "10:00"));
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(weekdayOf(MON)).toBe("mon");
  });
});

describe("availableDays", () => {
  it("cuts the working hours into meetings that fit", () => {
    expect(times(settings(), calendar())).toEqual([`${MON} 10:00`, `${MON} 11:00`, `${MON} 12:00`]);
    // 45 minutes: 12:15–13:00 is the last that ends in time.
    expect(times(settings({ durationMinutes: 45 }), calendar())).toEqual([`${MON} 10:00`, `${MON} 10:45`, `${MON} 11:30`, `${MON} 12:15`]);
  });

  it("offers several stretches in a day, and skips days with no hours", () => {
    const s = settings({ weeklyHours: { mon: [{ from: "15:00", to: "16:00" }, { from: "10:00", to: "11:00" }] }, maxDaysAhead: 7 });
    expect(times(s, calendar())).toEqual([`${MON} 10:00`, `${MON} 15:00`, "2027-01-11 10:00", "2027-01-11 15:00"]);
  });

  it("leaves out times that overlap a meeting", () => {
    const busy = [{ start: at(MON, "11:30"), end: at(MON, "12:00") }];
    expect(times(settings(), calendar({ busy }))).toEqual([`${MON} 10:00`, `${MON} 12:00`]);
  });

  it("keeps the gap on both sides of a meeting", () => {
    const busy = [{ start: at(MON, "11:00"), end: at(MON, "12:00") }];
    expect(times(settings(), calendar({ busy }))).toEqual([`${MON} 10:00`, `${MON} 12:00`]);
    expect(times(settings({ bufferMinutes: 15 }), calendar({ busy }))).toEqual([]);
  });

  it("leaves out past times and those inside the notice", () => {
    expect(times(settings(), calendar(), at(MON, "10:00"))).toEqual([`${MON} 11:00`, `${MON} 12:00`]);
    expect(times(settings({ minNoticeHours: 3 }), calendar())).toEqual([`${MON} 12:00`]);
    expect(times(settings({ minNoticeHours: 24, maxDaysAhead: 7 }), calendar())[0]).toBe("2027-01-11 10:00");
  });

  it("leaves out approved leave and firm holidays", () => {
    const s = settings({ maxDaysAhead: 14 });
    const all = ["2027-01-04", "2027-01-11", "2027-01-18"];
    expect(availableDays(s, calendar(), NOW).map((d) => d.date)).toEqual(all);
    expect(availableDays(s, calendar({ leave: [{ from: "2027-01-09", to: "2027-01-11" }] }), NOW).map((d) => d.date)).toEqual([all[0], all[2]]);
    expect(availableDays(s, calendar({ holidays: ["2027-01-18"] }), NOW).map((d) => d.date)).toEqual([all[0], all[1]]);
  });

  it("stops at the last bookable day", () => {
    expect(times(settings({ maxDaysAhead: 6 }), calendar())).toHaveLength(3);
    expect(times(settings({ maxDaysAhead: 7 }), calendar())).toHaveLength(6);
  });

  it("only an exact offered start can be booked", () => {
    const days = availableDays(settings(), calendar(), NOW);
    expect(isOffered(days, at(MON, "10:00"))).toBe(true);
    expect(isOffered(days, at(MON, "10:30"))).toBe(false);
    expect(isOffered(days, at(MON, "13:00"))).toBe(false);
  });
});

describe("settings", () => {
  it("refuses hours that end before they start, overlap or are not times", () => {
    expect(weeklyHoursError(DEFAULT_BOOKING_SETTINGS.weeklyHours)).toBeNull();
    expect(weeklyHoursError({ mon: [{ from: "13:00", to: "10:00" }] })).toMatch(/end after/);
    expect(weeklyHoursError({ mon: [{ from: "14:00", to: "18:00" }, { from: "10:00", to: "15:00" }] })).toMatch(/overlap/);
    expect(weeklyHoursError({ mon: [{ from: "25:00", to: "26:00" }] })).toMatch(/times of day/);
    expect(weeklyHoursError({ mon: [{ from: "10:00", to: "13:00" }, { from: "13:00", to: "15:00" }] })).toBeNull();
  });

  it("accepts part of the settings and nothing unknown", () => {
    expect(BookingSettingsPatch.parse({ isActive: false })).toEqual({ isActive: false });
    expect(BookingSettingsPatch.parse({ title: "  " })).toEqual({ title: null });
    expect(BookingSettingsPatch.safeParse({ durationMinutes: 20 }).success).toBe(false);
    expect(BookingSettingsPatch.safeParse({ userId: "x" }).success).toBe(false);
    expect(BookingSettingsPatch.safeParse({ token: "x" }).success).toBe(false);
    expect(BookingSettingsPatch.safeParse({ ...DEFAULT_BOOKING_SETTINGS, isActive: true }).success).toBe(true);
  });
});

describe("parseBookingSubmission", () => {
  const ok = { start: "2027-01-04T04:30:00.000Z", name: " Asha  Mehta ", phone: "+91 98250 12345", email: "Asha@Example.com" };

  it("cleans what was typed", () => {
    const p = parseBookingSubmission(ok);
    expect(p).toMatchObject({ kind: "ok", value: { start: at(MON, "10:00"), name: "Asha Mehta", phoneLast10: "9825012345", email: "asha@example.com", topic: null } });
  });

  it("asks again for a missing time, name or mobile", () => {
    expect(parseBookingSubmission({ ...ok, start: "" }).kind).toBe("invalid");
    expect(parseBookingSubmission({ ...ok, name: "A" }).kind).toBe("invalid");
    expect(parseBookingSubmission({ ...ok, phone: "12345" }).kind).toBe("invalid");
    expect(parseBookingSubmission({ ...ok, email: "nope" }).kind).toBe("invalid");
    expect(parseBookingSubmission(null).kind).toBe("invalid");
  });

  it("traps a bot that fills the hidden field", () => {
    expect(parseBookingSubmission({ ...ok, website: "http://x" }).kind).toBe("trap");
  });
});

describe("buildIcs", () => {
  it("writes the event in UTC with its text escaped", () => {
    const ics = buildIcs({ start: "2027-01-04T04:30:00.000Z", durationMinutes: 45, title: "Review, plan; next", location: "12 MG Road, Surat", now: NOW });
    expect(ics).toContain("DTSTART:20270104T043000Z\r\n");
    expect(ics).toContain("DTEND:20270104T051500Z\r\n");
    expect(ics).toContain("SUMMARY:Review\\, plan\\; next\r\n");
    expect(ics).toContain("LOCATION:12 MG Road\\, Surat\r\n");
  });
});
