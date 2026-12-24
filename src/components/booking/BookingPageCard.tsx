"use client";

/**
 * Settings → Profile → "Booking link": the person's own public booking page.
 * On / off and "New link" act at once; everything else saves with the button.
 * API: PATCH /api/me/booking-page.
 */

import { useEffect, useRef, useState } from "react";
import { CalendarClock, Copy, ExternalLink, Plus, X } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClass } from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { Field } from "@/components/ui/Field";
import { SelectField } from "@/components/ui/SelectField";
import { TimeField } from "@/components/ui/TimeField";
import { notify } from "@/components/ui/Toast";
import type { MyBookingPage } from "@/lib/booking/page";
import {
  BOOKING_DURATIONS,
  BOOKING_MODES,
  BOOKING_MODE_LABEL,
  BUFFER_CHOICES,
  DAYS_AHEAD_CHOICES,
  MAX_RANGES_PER_DAY,
  NOTICE_CHOICES,
  weeklyHoursError,
  type BookingMode,
  type BookingSettings,
} from "@/lib/booking/settings";
import type { HourRange, Weekday } from "@/lib/booking/slots";
import { copyBookingLink } from "./link";

const DAYS: Array<[Weekday, string]> = [
  ["mon", "Monday"],
  ["tue", "Tuesday"],
  ["wed", "Wednesday"],
  ["thu", "Thursday"],
  ["fri", "Friday"],
  ["sat", "Saturday"],
  ["sun", "Sunday"],
];

const minutes = (n: number) => (n === 0 ? "None" : `${n} minutes`);
const notice = (n: number) => (n === 0 ? "None" : n < 24 ? `${n} hour${n === 1 ? "" : "s"}` : `${n / 24} day${n === 24 ? "" : "s"}`);

/** The choices, plus the saved value when it is not one of them. */
const withCurrent = (choices: readonly number[], current: number) =>
  choices.includes(current) ? choices : [...choices, current].sort((a, b) => a - b);

const settingsOf = (p: MyBookingPage): BookingSettings => ({
  title: p.title,
  durationMinutes: p.durationMinutes,
  weeklyHours: p.weeklyHours,
  bufferMinutes: p.bufferMinutes,
  minNoticeHours: p.minNoticeHours,
  maxDaysAhead: p.maxDaysAhead,
  mode: p.mode,
  location: p.location,
});

export function BookingPageCard({ initial }: { initial: MyBookingPage }) {
  const [page, setPage] = useState(initial);
  const [form, setForm] = useState<BookingSettings>(() => settingsOf(initial));
  const [busy, setBusy] = useState<"toggle" | "link" | "save" | null>(null);

  // Opened from "My booking link": the cards above arrive late, so the browser's own jump lands short.
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.location.hash !== "#booking-link") return;
    const t = setTimeout(() => card.current?.scrollIntoView({ block: "start", behavior: "instant" }), 300);
    return () => clearTimeout(t);
  }, []);

  const set = <K extends keyof BookingSettings>(k: K, v: BookingSettings[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setDay = (day: Weekday, ranges: HourRange[]) =>
    setForm((f) => ({ ...f, weeklyHours: { ...f.weeklyHours, [day]: ranges } }));
  const hoursError = weeklyHoursError(form.weeklyHours);
  const noHours = DAYS.every(([d]) => !form.weeklyHours[d]?.length);

  async function patch(what: "toggle" | "link" | "save", body: Record<string, unknown>, done: string) {
    setBusy(what);
    try {
      const res = await fetch("/api/me/booking-page", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(j.error ?? "That didn't work. Please try again.");
        return;
      }
      setPage(j.page);
      // "New link" and switching off leave unsaved edits on screen as they are.
      if ("durationMinutes" in body) setForm(settingsOf(j.page));
      notify.success(done);
    } catch {
      notify.error("That didn't work. Please check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  async function newLink() {
    const ok = await confirmDialog({
      title: "Replace the link?",
      message: "The current link stops working at once, wherever you have shared it.",
      confirmLabel: "New link",
      tone: "danger",
    });
    if (ok) await patch("link", { newLink: true }, "New link ready.");
  }

  const blocked = busy !== null;
  const cannotSave = blocked || !!hoursError || noHours;

  return (
    <div ref={card} id="booking-link" className="scroll-mt-24">
      <Card>
        <CardHeader
          title="Booking link"
          icon={<CalendarClock className="size-4" aria-hidden />}
          action={
            <>
              <Badge tone={page.isActive ? "success" : "neutral"}>{page.isActive ? "On" : "Off"}</Badge>
              {page.isActive ? (
                <Button size="sm" loading={busy === "toggle"} disabled={blocked} onClick={() => patch("toggle", { isActive: false }, "Booking link switched off.")}>
                  Switch off
                </Button>
              ) : (
                <Button
                  size="sm"
                  loading={busy === "toggle"}
                  disabled={cannotSave}
                  onClick={() => patch("toggle", { ...form, isActive: true }, "Booking link switched on.")}
                >
                  Switch on
                </Button>
              )}
            </>
          }
        />
        <CardBody className="space-y-5">
          {page.isActive && page.token && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" icon={<Copy className="size-3.5" aria-hidden />} onClick={() => void copyBookingLink(page.token!)}>
                Copy link
              </Button>
              <a href={`/book/${page.token}`} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "sm")}>
                <ExternalLink className="size-3.5" aria-hidden /> Open
              </a>
              <Button size="sm" variant="ghost" loading={busy === "link"} disabled={blocked} onClick={newLink}>
                New link
              </Button>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Title" optional>
              {(id) => (
                <input id={id} className="input-base" value={form.title ?? ""} maxLength={120} onChange={(e) => set("title", e.target.value)} />
              )}
            </Field>
            <Field label="Meeting length">
              {(id) => (
                <SelectField id={id} value={form.durationMinutes} onChange={(e) => set("durationMinutes", Number(e.target.value))}>
                  {BOOKING_DURATIONS.map((n) => <option key={n} value={n}>{minutes(n)}</option>)}
                </SelectField>
              )}
            </Field>
            <Field label="Where">
              {(id) => (
                <SelectField id={id} value={form.mode} onChange={(e) => set("mode", e.target.value as BookingMode)}>
                  {BOOKING_MODES.map((m) => <option key={m} value={m}>{m === "client_place" ? "Client's place" : BOOKING_MODE_LABEL[m]}</option>)}
                </SelectField>
              )}
            </Field>
            {(form.mode === "office" || form.mode === "online") && (
              <Field label={form.mode === "online" ? "Meeting link" : "Office address"} optional>
                {(id) => (
                  <input id={id} className="input-base" value={form.location ?? ""} maxLength={500} onChange={(e) => set("location", e.target.value)} />
                )}
              </Field>
            )}
            <Field label="Gap between meetings">
              {(id) => (
                <SelectField id={id} value={form.bufferMinutes} onChange={(e) => set("bufferMinutes", Number(e.target.value))}>
                  {withCurrent(BUFFER_CHOICES, form.bufferMinutes).map((n) => <option key={n} value={n}>{minutes(n)}</option>)}
                </SelectField>
              )}
            </Field>
            <Field label="Notice needed">
              {(id) => (
                <SelectField id={id} value={form.minNoticeHours} onChange={(e) => set("minNoticeHours", Number(e.target.value))}>
                  {withCurrent(NOTICE_CHOICES, form.minNoticeHours).map((n) => <option key={n} value={n}>{notice(n)}</option>)}
                </SelectField>
              )}
            </Field>
            <Field label="Bookable up to">
              {(id) => (
                <SelectField id={id} value={form.maxDaysAhead} onChange={(e) => set("maxDaysAhead", Number(e.target.value))}>
                  {withCurrent(DAYS_AHEAD_CHOICES, form.maxDaysAhead).map((n) => <option key={n} value={n}>{`${n} days ahead`}</option>)}
                </SelectField>
              )}
            </Field>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-foreground">Weekly hours</legend>
            <div className="divide-y divide-border rounded-lg border border-border">
              {DAYS.map(([day, label]) => (
                <DayHours key={day} label={label} ranges={form.weeklyHours[day] ?? []} onChange={(r) => setDay(day, r)} />
              ))}
            </div>
            {(hoursError || noHours) && (
              <p role="alert" className="text-xs text-destructive">
                {hoursError ?? "Choose at least one day."}
              </p>
            )}
          </fieldset>

          <Button loading={busy === "save"} disabled={cannotSave} onClick={() => patch("save", form, "Booking settings saved.")}>
            Save booking settings
          </Button>
        </CardBody>
      </Card>
    </div>
  );
}

function DayHours({ label, ranges, onChange }: { label: string; ranges: HourRange[]; onChange: (r: HourRange[]) => void }) {
  const on = ranges.length > 0;
  const change = (i: number, patch: Partial<HourRange>) => onChange(ranges.map((r, x) => (x === i ? { ...r, ...patch } : r)));
  /** The next stretch starts an hour after the last one ends. */
  const add = () => {
    const from = Math.min(22, Number(ranges[ranges.length - 1]?.to.slice(0, 2) ?? 9) + 1);
    const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;
    onChange([...ranges, { from: hh(from), to: hh(Math.min(23, from + 2)) }]);
  };
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-2 px-3 py-2.5">
      <label className="flex h-8 w-32 shrink-0 items-center gap-2 text-sm">
        <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked ? [{ from: "10:00", to: "18:00" }] : [])} />
        {label}
      </label>
      {on && (
        <div className="min-w-0 space-y-2">
          {ranges.map((r, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <TimeField value={r.from} onChange={(from) => change(i, { from })} />
              <span className="text-sm text-muted-foreground">to</span>
              <TimeField value={r.to} onChange={(to) => change(i, { to })} />
              {ranges.length > 1 && (
                <button type="button" className="btn-icon" aria-label={`Remove these ${label} hours`} onClick={() => onChange(ranges.filter((_, x) => x !== i))}>
                  <X className="size-4" aria-hidden />
                </button>
              )}
            </div>
          ))}
          {ranges.length < MAX_RANGES_PER_DAY && (
            <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" aria-hidden />} onClick={add}>
              Add hours
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
