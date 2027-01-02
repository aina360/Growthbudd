"use client";

/**
 * The public booking page — the client half of /book/[token]. Pick a day, pick
 * a time, type a name and mobile. It posts to /api/public/booking/[token]; a
 * time taken meanwhile comes back as 409 with the times still free.
 */

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { CalendarPlus, CheckCircle2, Clock, Loader2, MapPin } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { PrivacyNoticeLink } from "@/components/privacy/PrivacyNoticeLink";
import { buildIcs } from "@/lib/booking/ics";
import { BOOKING_MODE_LABEL, type BookingMode } from "@/lib/booking/settings";
import type { BookingDay } from "@/lib/booking/slots";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PhoneField } from "@/components/ui/PhoneField";

type Firm = { tenantId: string; name: string; logoUrl: string | null; primaryColor: string | null; arn: string | null };

// 16px: iOS zooms the page into any smaller input.
const INPUT = "input-base w-full text-base";
const DAYS_SHOWN = 8;
const EMPTY = { name: "", phone: "", email: "", topic: "", address: "" };

export function PublicBookingPage({
  token,
  firm,
  personName,
  title,
  durationMinutes,
  mode,
  officeAddress,
}: {
  token: string;
  firm: Firm;
  personName: string;
  title: string | null;
  durationMinutes: number;
  mode: BookingMode;
  officeAddress: string | null;
}) {
  const brand = firm.primaryColor || "#1e3a8a";
  const heading = title ?? `Meeting with ${personName}`;
  const api = `/api/public/booking/${encodeURIComponent(token)}`;

  const [days, setDays] = useState<BookingDay[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [shown, setShown] = useState(DAYS_SHOWN);
  const [date, setDate] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [f, setF] = useState(EMPTY);
  // Honeypot: a person never sees it, a form-filling bot fills it.
  const [hp, setHp] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ start: string; location: string | null } | null>(null);

  // Times are India time; say so only to someone whose clock is not.
  const [abroad, setAbroad] = useState(false);

  /** New times: keep the chosen day when it still has some. */
  const show = useCallback((next: BookingDay[]) => {
    setDays(next);
    setSlot(null);
    setDate((d) => (d && next.some((x) => x.date === d) ? d : (next[0]?.date ?? null)));
  }, []);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const res = await fetch(`${api}/slots`, { cache: "no-store" });
      const j = await res.json();
      if (!res.ok || !Array.isArray(j.days)) throw new Error();
      show(j.days);
    } catch {
      setLoadFailed(true);
    }
  }, [api, show]);

  useEffect(() => {
    setAbroad(new Date().getTimezoneOffset() !== -330);
    void load();
  }, [load]);

  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!slot || busy) return;
    setErr(null);
    setBusy(true);
    try {
      const res = await fetch(api, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...f, start: slot, website: hp || undefined }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(j.error ?? "Your meeting could not be booked. Please try again.");
        if (res.status === 409 && Array.isArray(j.days)) show(j.days);
        return;
      }
      setDone({ start: j.start ?? slot, location: j.location ?? null });
    } catch {
      setErr("Your meeting could not be booked. Please check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const alert = err && (
    <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
      {err}
    </p>
  );

  if (done) {
    return (
      <Shell firm={firm} brand={brand}>
        <div className="space-y-5 p-6 text-center sm:p-8" role="status">
          <CheckCircle2 className="mx-auto size-12" style={{ color: brand }} aria-hidden />
          <h2 className="text-xl font-semibold text-foreground">Meeting booked</h2>
          <div className="space-y-1 text-sm text-foreground">
            <p className="text-base font-semibold">{when(done.start)}</p>
            <p>
              {personName} · {durationMinutes} minutes · {BOOKING_MODE_LABEL[mode]}
            </p>
            {done.location && <Place value={done.location} />}
          </div>
          <Button
            icon={<CalendarPlus className="size-4" aria-hidden />}
            onClick={() =>
              downloadIcs(
                buildIcs({
                  start: done.start,
                  durationMinutes,
                  title: `${heading} (${firm.name})`,
                  location: done.location ?? BOOKING_MODE_LABEL[mode],
                  now: Date.now(),
                }),
              )
            }
          >
            Add to calendar
          </Button>
        </div>
      </Shell>
    );
  }

  const day = days?.find((d) => d.date === date) ?? null;

  return (
    <Shell firm={firm} brand={brand}>
      <div className="space-y-5 p-6 sm:p-8">
        <div className="space-y-1.5">
          <h2 className="text-xl font-semibold text-foreground">{heading}</h2>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            {title && <span>{personName}</span>}
            <span className="inline-flex items-center gap-1">
              <Clock className="size-3.5" aria-hidden /> {durationMinutes} minutes
            </span>
            <span className="inline-flex items-center gap-1">
              <MapPin className="size-3.5 shrink-0" aria-hidden /> {officeAddress ?? BOOKING_MODE_LABEL[mode]}
            </span>
            {abroad && <span>India time</span>}
          </p>
        </div>

        {loadFailed ? (
          <div className="space-y-3 text-sm text-muted-foreground">
            <p role="alert">The free times could not be loaded.</p>
            <Button onClick={() => void load()}>Try again</Button>
          </div>
        ) : days === null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Loading free times…
          </p>
        ) : slot ? (
          <form onSubmit={submit} className="space-y-4" noValidate>
            <div className="flex items-center justify-between gap-3 rounded-lg bg-secondary px-4 py-3">
              <span className="text-sm font-semibold text-foreground">{when(slot)}</span>
              <Button variant="link" onClick={() => setSlot(null)}>
                Change
              </Button>
            </div>

            {/* Honeypot — off-screen, out of the tab order, hidden from screen readers. */}
            <input
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={hp}
              onChange={(e) => setHp(e.target.value)}
              aria-hidden="true"
              style={{ position: "absolute", left: "-10000px", width: "1px", height: "1px", opacity: 0 }}
            />

            <Field label="Name" required>
              {(id) => <input id={id} className={INPUT} value={f.name} onChange={set("name")} autoComplete="name" maxLength={120} required />}
            </Field>
            <Field label="Mobile" required>
              {(id) => (
                <PhoneField id={id} value={f.phone} onChange={(phone) => setF((s) => ({ ...s, phone }))} autoComplete="tel" required />
              )}
            </Field>
            {mode === "client_place" && (
              <Field label="Address to meet at" required>
                {(id) => (
                  <input id={id} className={INPUT} value={f.address} onChange={set("address")} autoComplete="street-address" maxLength={300} required />
                )}
              </Field>
            )}
            <Field label="Email" optional>
              {(id) => <input id={id} type="email" className={INPUT} value={f.email} onChange={set("email")} autoComplete="email" maxLength={254} />}
            </Field>
            <Field label="What is it about?" optional>
              {(id) => <input id={id} className={INPUT} value={f.topic} onChange={set("topic")} maxLength={200} />}
            </Field>

            {alert}
            <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full" style={{ backgroundColor: brand }}>
              {busy ? "Booking…" : "Book meeting"}
            </Button>
          </form>
        ) : (
          <div className="space-y-5">
            {alert}
            {days.length === 0 ? (
              <p className="text-sm text-muted-foreground">No free times right now. Please contact {firm.name} directly.</p>
            ) : (
              <>
                <div className="space-y-2">
                  <div className="grid grid-cols-4 gap-2" role="group" aria-label="Day">
                    {days.slice(0, shown).map((d) => (
                      <Choice key={d.date} on={d.date === date} brand={brand} onClick={() => setDate(d.date)}>
                        <span className="block text-xs">{formatDate(d.date, "weekday").split(",")[0]}</span>
                        <span className="block font-semibold">{formatDate(d.date, "dayMonth")}</span>
                      </Choice>
                    ))}
                  </div>
                  {days.length > shown && (
                    <Button variant="ghost" size="sm" onClick={() => setShown((n) => n + DAYS_SHOWN)}>
                      More dates
                    </Button>
                  )}
                </div>
                {day && (
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" role="group" aria-label={`Time on ${formatDate(day.date)}`}>
                    {day.slots.map((s) => (
                      <Choice
                        key={s}
                        on={false}
                        brand={brand}
                        onClick={() => {
                          setErr(null);
                          setSlot(s);
                        }}
                      >
                        {formatDate(s, "time")}
                      </Choice>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </Shell>
  );
}

/** "Mon, 7 Sep, 5:00 PM" — India time, whatever the visitor's clock says. */
const when = (iso: string) => `${formatDate(iso, "weekday")}, ${formatDate(iso, "time")}`;

function downloadIcs(text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/calendar;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "meeting.ics";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** An address as text, a meeting link as a link. */
function Place({ value }: { value: string }) {
  if (!/^https?:\/\//i.test(value)) return <p className="break-words">{value}</p>;
  return (
    <p>
      <a href={value} target="_blank" rel="noopener noreferrer" className="break-all underline">
        {value}
      </a>
    </p>
  );
}

function Choice({ on, brand, onClick, children }: { on: boolean; brand: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "min-h-10 rounded-lg border px-1.5 py-2 text-center text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        on ? "border-transparent text-white" : "border-border bg-card text-foreground hover:bg-secondary",
      )}
      style={on ? { backgroundColor: brand } : undefined}
    >
      {children}
    </button>
  );
}

function Shell({ firm, brand, children }: { firm: Firm; brand: string; children: ReactNode }) {
  return (
    <main className="min-h-screen bg-secondary px-4 py-6 sm:py-12">
      <div className="mx-auto max-w-xl overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="flex items-center gap-3 px-6 py-5 text-white sm:px-8" style={{ backgroundColor: brand }}>
          {firm.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={firm.logoUrl} alt="" className="h-10 w-auto rounded bg-white p-1" />
          )}
          <h1 className="text-base font-semibold">{firm.name}</h1>
        </div>
        {children}
        {firm.arn && (
          <div className="border-t border-border px-6 py-3 text-xs text-muted-foreground sm:px-8">
            {firm.name} · AMFI-registered Mutual Fund Distributor · ARN-{firm.arn.replace(/^ARN-?/i, "")}
          </div>
        )}
      </div>
      <PrivacyNoticeLink tenantId={firm.tenantId} firmName={firm.name} className="mt-4" />
    </main>
  );
}
