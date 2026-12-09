/**
 * Home — the field salesperson's daily cockpit. Greeting → book
 * at a glance → WEEK STRIP (tap any of the next 14 days to see its schedule) →
 * THE DAY'S PLAN (meetings, follow-ups, tasks — each actionable inline: call /
 * WhatsApp / complete / open) → my numbers this month → recently viewed.
 * Birthdays and investment anniversaries live under the header cake only.
 * Data: /api/me + /api/dashboard/home + /api/dashboard/my-day?date=.
 *
 * Creating something is ONE "+" (bottom right) that opens a sheet — Log call,
 * New task, New lead, Schedule meeting, Service request — each listed only for
 * the capability its server route checks.
 */

import { celebrate } from "../../../src/components/Celebration";
import React from "react";
import { View, Pressable, Linking, ScrollView, StyleSheet, AppState } from "react-native";
import { useRouter } from "expo-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import Animated, { FadeInUp } from "react-native-reanimated";
import { Feather } from "@expo/vector-icons";
import { Screen } from "../../../src/components/ui/Screen";
import { Card } from "../../../src/components/ui/Card";
import { Text } from "../../../src/components/ui/Text";
import { StatusPill } from "../../../src/components/ui/StatusPill";
import { Skeleton } from "../../../src/components/ui/Skeleton";
import { FAB } from "../../../src/components/ui/FAB";
import { BottomSheet } from "../../../src/components/ui/BottomSheet";
import { useMe, hasAnyCap } from "../../../src/api/me";
import { queuedPatch, useOfflineQueue } from "../../../src/lib/offlineQueue";
import { useDashboardHome, useMyDay, useMyPerformance, isoDay, type Kpi, type DayMeeting, type DayFollowup, type DayTask, type Touchpoint, type AgendaDay, type MyPerformance, type PerfKpi } from "../../../src/features/dashboard/api";
import { useCommandCenter, toneColor, featherIcon, toMobileRoute, type CommandGroup, type CommandItem } from "../../../src/features/command-center/api";
import { useRecentlyViewed } from "../../../src/state/recentlyViewed";
import { startCall } from "../../../src/features/activities/callAndLog";
import { openWhatsApp } from "../../../src/features/activities/whatsapp";
import { useAttendance, findDay, isoDay as attIsoDay } from "../../../src/features/attendance/api";
import { toast } from "../../../src/lib/toast";
import { inr, initials, titleCase, fmtTime, num, arr, toNumber } from "../../../src/lib/format";
import { SafeSection } from "../../../src/components/ErrorBoundaries";
import { MyDayCard } from "../../../src/features/home/MyDayCard";
import { useApprovals } from "../../../src/features/approvals/api";
import { HomeHero } from "../../../src/features/home/HomeHero";
import { spacing, palette, radius, fontWeight } from "../../../src/theme/tokens";
import { toneColors, type Tone } from "../../../src/theme";
import { asIcon } from "../../../src/lib/icons";

const LICENSE_TONE: Record<string, Tone> = {
  active: "success", trial: "info", past_due: "warning", suspended: "danger", expired: "danger", pending: "warning", cancelled: "danger", no_subscription: "neutral",
};
const firstName = (n?: string | null) => (n ?? "").trim().split(" ")[0] || "there";
/** Opens WhatsApp and records the touch on the client's timeline. */
const openWa = (
  phone: string | null | undefined,
  text: string,
  subject?: { type: "investor" | "lead"; id: string | null; name?: string | null; purpose?: string }
) => openWhatsApp({ phone, text, subjectType: subject?.type, subjectId: subject?.id, name: subject?.name, purpose: subject?.purpose });
/** India time, whatever zone the phone is in; "" for none. */
const timeLabel = (at?: string | null): string => fmtTime(at);
const PRIORITY_TONE: Record<string, Tone> = { urgent: "danger", high: "warning", normal: "info", low: "neutral" };

// ── Week strip helpers ──
/** "2026-07-21" → a local Date (never `new Date(str)`, which parses as UTC). */
const fromIsoDay = (s?: string | null) => {
  const [y, m, d] = String(s ?? "").split("-").map(Number);
  return y && m && d ? new Date(y, m - 1, d) : new Date();
};
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS_SHORT = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "Today" / "Tomorrow" / "Tue, 21 Jul" — the plan section's heading. */
function dayHeading(iso: string, today: string): string {
  const d = fromIsoDay(iso);
  const diff = Math.round((d.getTime() - fromIsoDay(today).getTime()) / 86400000);
  if (diff === 0) return "TODAY'S PLAN";
  if (diff === 1) return "TOMORROW'S PLAN";
  return `${WEEKDAYS[d.getDay()].toUpperCase()}, ${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
}
const DOT_COLORS = { meetings: palette.brand, followups: palette.warning, tasks: palette.violet };

/** Command-queue groups already shown by the day's plan / touchpoints — excluded
 *  from "Needs you now" so the same item never appears twice on Home. */
const PLAN_COVERS = new Set(["tasks_overdue", "lead_followups", "meetings_today", "birthdays_today", "birthdays"]);
/** Home worklist chips the day's plan already lists item by item (on today). */
const PLAN_CHIPS = new Set(["tasksOverdue", "tasksToday", "followupsDue", "meetingsToday"]);
/** Never chips on Home: overdue reviews are the "Needs you now" card, with the same count and the clients to open. */
const NEVER_CHIPS = new Set(["reviewsDue"]);
/** Days the attendance seed marks as not a working day — no clock-in nudge. */
const OFF_DAY = new Set(["week_off", "holiday", "on_leave"]);

export default function Home() {
  const router = useRouter();
  const qc = useQueryClient();
  const { t } = useTranslation();
  const me = useMe();
  const dash = useDashboardHome();
  const [today, setToday] = React.useState(() => isoDay(new Date()));
  const [selected, setSelected] = React.useState(today);
  const todayRef = React.useRef(today);
  React.useEffect(() => {
    const refreshDay = () => {
      const next = isoDay(new Date());
      const previous = todayRef.current;
      if (previous !== next) { todayRef.current = next; setToday(next); setSelected(value => value === previous ? next : value); }
    };
    const sub = AppState.addEventListener("change", state => { if (state === "active") refreshDay(); });
    const timer = setInterval(refreshDay, 30_000);
    return () => { sub.remove(); clearInterval(timer); };
  }, []);
  const roles = me.data?.user?.roles ?? [];
  const manager = roles.includes("owner") || roles.includes("branch_head");
  const operations = !manager && roles.some(r => ["ops", "back_office"].includes(r));
  const day = useMyDay(selected);
  const perf = useMyPerformance();
  const cc = useCommandCenter();
  const attendance = useAttendance({ employee: "me", date: attIsoDay(new Date()) });
  const todayAttendance = findDay(attendance.data, me.data?.user?.id, attIsoDay(new Date()));
  const isToday = selected === today;

  // "Act now" = the money-at-risk band (bounced SIPs, rejected mandates,
  // redemption risk, SLA breaches) — an MFD's most expensive daily miss.
  // Skip the groups the day's plan already renders, or Home lists them twice:
  // tasks_overdue IS my-day's overdue-task sweep, and lead_followups its follow-ups.
  const urgent = arr<CommandGroup>(cc.data?.groups)
    .filter((g) => g && g.severity === "now" && toNumber(g.count) > 0 && !PLAN_COVERS.has(g.key))
    .map((g) => ({ ...g, count: toNumber(g.count), items: arr<CommandItem>(g.items).filter((i) => i && typeof i === "object") }));
  // Amounts may arrive as numeric strings: add numbers, never concatenate.
  const atRisk = urgent.reduce((sum, g) => sum + g.items.reduce((s, i) => s + toNumber(i.amount), 0), 0);

  const complete = useMutation({
    mutationFn: (id: string) => queuedPatch(`/api/tasks/${id}`, { status: "completed" }, "Task completion"),
    onSuccess: (saved) => { if (saved !== null) { toast.success("Task completed"); celebrate(); } qc.invalidateQueries({ queryKey: ["my-day"] }); qc.invalidateQueries({ queryKey: ["tasks"] }); qc.invalidateQueries({ queryKey: ["dashboard-home"] }); },
  });

  const refetch = () => { me.refetch(); dash.refetch(); day.refetch(); perf.refetch(); cc.refetch(); };

  const kpis = dash.data?.kpis ?? [];
  const byKey = (k: string): Kpi | undefined => kpis.find((x) => x.key === k);
  // A figure the server did not send is "—", never ₹0 / 0.
  const fmt = (k?: Kpi): string => (!k || k.value == null ? "—" : k.format === "inr" ? inr(k.value) : num(k.value));
  const caps = me.data?.capabilities;
  const creates = createActions(caps, me.data?.user.roles);
  const [createOpen, setCreateOpen] = React.useState(false);
  // Counts the day's plan doesn't already list (on today it lists overdue and
  // today's tasks, follow-ups and meetings one by one — the chip repeated them).
  const planShown = isToday && !day.isError && !!day.data;
  const attention = (dash.data?.worklist ?? []).filter((w) => w.count > 0 && !!w.href && !NEVER_CHIPS.has(w.key) && !(planShown && PLAN_CHIPS.has(w.key)));
  const recent = useRecentlyViewed((s) => s.items);

  const md = day.data;
  const todaysTasks = React.useMemo(() => (isToday ? (md?.tasks ?? []).filter((t) => !t.overdue) : md?.tasks ?? []), [md, isToday]);
  const overdueTasks = isToday ? (md?.tasks ?? []).filter(t => t.overdue) : [];
  const planEmpty = !!md && md.meetings.length === 0 && md.followups.length === 0 && todaysTasks.length === 0 && overdueTasks.length === 0;

  return (
    <View style={{ flex: 1 }}>
    {/* Bottom padding clears the "+" so it never covers the last row. */}
    <Screen scroll padded onRefresh={refetch} refreshing={me.isRefetching || dash.isRefetching || day.isRefetching} contentStyle={{ paddingTop: spacing.lg, paddingBottom: creates.length ? 96 : spacing["3xl"] }}>
      {/* Greeting + the day's first action (clock in), in the firm's colour. */}
      <Animated.View entering={FadeInUp.duration(300)}>
        <HomeHero
          loading={me.isLoading}
          name={firstName(me.data?.user.name)}
          role={me.data?.user.roleLabel}
          // The plan's state is the owner's business — an RM never sees "Trial".
          license={me.data?.user.roles?.includes("owner") ? me.data?.license?.status : null}
          attendanceLoaded={!!attendance.data}
          today={todayAttendance}
        />
      </Animated.View>


      {/* MY DAY — yesterday / today / tomorrow at a glance. */}
      <SafeSection label="my day"><MyDayCard /></SafeSection>
      <ApprovalsBanner />

      {manager || operations ? <Card style={{ marginTop: spacing.lg }}>
        <Text variant="subtitle">{manager ? (roles.includes("owner") ? "Firm overview" : "Your branch") : operations ? "Operations desk" : "Your day, in focus"}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.md, marginTop: spacing.sm }}>
          {(manager ? [{ label: "Team today", route: "/m/team-today" }, { label: "Overdue reviews", route: "/m/reviews-cleanup" }, { label: "Monthly targets", route: "/m/mobile-targets" }, { label: "Team tasks", route: "/(app)/(tabs)/tasks?due=overdue" }, { label: "Business", route: "/m/business-entries" }]
            : operations ? [{ label: "Enter business", route: "/m/business-entries?create=1" }, { label: "Service requests", route: "/m/service-requests" }, { label: "Tasks", route: "/(app)/(tabs)/tasks" }]
            : [{ label: "Overdue work", route: "/(app)/(tabs)/tasks?due=overdue" }, { label: "My targets", route: "/m/mobile-targets" }]).map(action => (
              <Pressable key={action.label} accessibilityRole="button" style={{ minHeight: 48, justifyContent: "center" }} onPress={() => router.push(action.route as any)}><Text tone="brand">{action.label}</Text></Pressable>
            ))}
        </View>
      </Card> : null}
      {manager ? <>
      {/* Hero — book at a glance */}
      {dash.isLoading ? (
        <Card style={{ marginTop: spacing.xl }}><Skeleton width="40%" height={14} /><Skeleton width="60%" height={32} style={{ marginTop: 10 }} /></Card>
      ) : (
        <Card style={{ marginTop: spacing.xl }}>
          <Text variant="caption" tone="faint">{(byKey("aum")?.label ?? "TOTAL AUM").toUpperCase()}</Text>
          <Text style={styles.hero}>{fmt(byKey("aum"))}</Text>
          {byKey("aum") && byKey("aum")!.value == null ? <Text variant="caption" tone="faint">No registrar data yet</Text> : null}
          <View style={styles.statRow}>
            <Stat label="Clients" value={fmt(byKey("clients"))} />
            <View style={styles.vline} />
            <Stat label="Monthly SIP" value={fmt(byKey("sipBook"))} />
            <View style={styles.vline} />
            <Stat label="Open Leads" value={fmt(byKey("leadsOpen"))} />
          </View>
        </Card>
      )}

      </> : null}
      {/* Attention chips (overdue / reviews due — counts that aren't in today's plan) */}
      {attention.length > 0 ? (
        <View style={styles.chipsRow}>
          {attention.map((w) => (
            <Pressable key={w.key} accessibilityRole="button" style={[styles.attnChip, { backgroundColor: toneColors(w.tone).bg }]} onPress={() => router.push(w.href as any)}>
              <Feather name={asIcon(w.icon)} size={12} color={toneColors(w.tone).fg} />
              <Text variant="caption" style={{ color: toneColors(w.tone).fg, fontWeight: fontWeight.semibold }}>{w.count} {(w.label || "items").toLowerCase()}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {/* WEEK STRIP — what's scheduled over the next 14 days; tap a day for its plan */}
      <View style={styles.stripHead}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.xs }}>
          <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: toneColors("info").bg, alignItems: "center", justifyContent: "center" }}>
            <Feather name="calendar" size={13} color={toneColors("info").fg} />
          </View>
          <Text variant="caption" style={{ letterSpacing: 0.6, color: palette.ink70, fontWeight: fontWeight.semibold }}>MY SCHEDULE</Text>
        </View>
        <Pressable onPress={() => router.push("/m/calendar" as any)} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 2, minHeight: 44, paddingLeft: spacing.sm }}>
          <Text variant="caption" style={{ color: palette.brand, fontWeight: fontWeight.semibold }}>Full calendar</Text>
          <Feather name="chevron-right" size={13} color={palette.brand} />
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.stripBleed} contentContainerStyle={styles.strip}>
        {(day.data?.agenda ?? []).map((a) => (
          <DayChip key={a.date} a={a} selected={a.date === selected} today={a.date === today} onPress={() => setSelected(a.date)} />
        ))}
      </ScrollView>

      {/* THE DAY'S PLAN */}
      <SectionLabel icon={isToday ? "sun" : "calendar"} text={dayHeading(selected, today)} />
      {day.isLoading ? (
        <Card><Skeleton width="70%" height={16} /><Skeleton width="50%" height={14} style={{ marginTop: 10 }} /></Card>
      ) : day.isError ? (<Card><Text tone="danger">Could not load this day.</Text><Pressable accessibilityRole="button" style={{ minHeight: 48, justifyContent: "center" }} onPress={() => day.refetch()}><Text tone="brand">Try again</Text></Pressable></Card>) : planEmpty ? (
        <Card flat style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
          <View style={[styles.roundIcon, { backgroundColor: toneColors(isToday ? "success" : "neutral").bg }]}><Feather name={isToday ? "check" : "calendar"} size={18} color={toneColors(isToday ? "success" : "neutral").fg} /></View>
          <Text variant="body" style={{ flex: 1, color: palette.ink }}>{isToday ? "You're clear for today — nice work." : "Nothing scheduled for this day."}</Text>
        </Card>
      ) : (
        <>
          {overdueTasks.length > 0 ? <PlanGroup title={`Overdue tasks (${md?.overdueTasks ?? overdueTasks.length})`}>
            {overdueTasks.slice(0, 5).map(t => <TaskRow key={t.id} t={t} busy={complete.isPending} onDone={() => complete.mutate(t.id)} onOpen={() => router.push(`/m/tasks/${t.id}` as any)} />)}
            <Pressable accessibilityRole="button" style={{ minHeight: 48, justifyContent: "center" }} onPress={() => router.push("/(app)/(tabs)/tasks?view=to_me&due=overdue" as any)}><Text tone="brand">See all {md?.overdueTasks ?? overdueTasks.length} overdue</Text></Pressable>
          </PlanGroup> : null}
          {(md?.meetings.length ?? 0) > 0 ? (
            <PlanGroup title={`Meetings (${md!.meetings.length})`}>
              {md!.meetings.map((m) => <MeetingRow key={m.id} m={m} onOpen={() => router.push(`/m/review-meetings/${m.id}` as any)} />)}
            </PlanGroup>
          ) : null}
          {(md?.followups.length ?? 0) > 0 ? (
            <PlanGroup title={`Follow-ups due (${md!.followups.length})`}>
              {md!.followups.map((f) => <FollowupRow key={f.id} f={f} onOpen={() => router.push(`/m/leads/${f.id}` as any)} />)}
            </PlanGroup>
          ) : null}
          {todaysTasks.length > 0 ? (
            <PlanGroup title={`Tasks due today (${todaysTasks.length})`}>
              <ScrollView style={styles.tasksScroll} nestedScrollEnabled showsVerticalScrollIndicator={todaysTasks.length > 4}>
                {todaysTasks.map((t) => <TaskRow key={t.id} t={t} busy={complete.isPending} onDone={() => complete.mutate(t.id)} onOpen={() => router.push(`/m/tasks/${t.id}` as any)} />)}
              </ScrollView>
            </PlanGroup>
          ) : null}
        </>
      )}

      {/* NEEDS YOU NOW — bounced SIPs, rejected mandates, redemption risk, SLA
          breaches. Money leaves the book when these wait, so they sit above the
          day's plan. Each row calls/WhatsApps the client without a detour. */}
      {urgent.length > 0 ? (
        <>
          <View style={styles.stripHead}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.xs }}>
              <Feather name="alert-triangle" size={13} color={toneColors("danger").fg} />
              <Text variant="caption" style={{ color: toneColors("danger").fg, letterSpacing: 0.6, fontWeight: fontWeight.semibold }}>NEEDS YOU NOW</Text>
            </View>
            {atRisk > 0 ? <Text variant="caption" tone="muted">{inr(atRisk)} at risk</Text> : null}
          </View>
          {urgent.map((g) => <SafeSection key={g.key} label={g.label || "this group"}><UrgentGroup g={g} router={router} /></SafeSection>)}
        </>
      ) : null}


      {!manager ? <>
      {/* Hero — book at a glance */}
      {dash.isLoading ? (
        <Card style={{ marginTop: spacing.xl }}><Skeleton width="40%" height={14} /><Skeleton width="60%" height={32} style={{ marginTop: 10 }} /></Card>
      ) : (
        <Card style={{ marginTop: spacing.xl }}>
          <Text variant="caption" tone="faint">{(byKey("aum")?.label ?? "TOTAL AUM").toUpperCase()}</Text>
          <Text style={styles.hero}>{fmt(byKey("aum"))}</Text>
          {byKey("aum") && byKey("aum")!.value == null ? <Text variant="caption" tone="faint">No registrar data yet</Text> : null}
          <View style={styles.statRow}>
            <Stat label="Clients" value={fmt(byKey("clients"))} />
            <View style={styles.vline} />
            <Stat label="Monthly SIP" value={fmt(byKey("sipBook"))} />
            <View style={styles.vline} />
            <Stat label="Open Leads" value={fmt(byKey("leadsOpen"))} />
          </View>
        </Card>
      )}

      </> : null}
      {/* MY NUMBERS — the "how am I doing" half of the day. Today's effort is the
          fast feedback; the month bars are what the RM is measured on. */}
      {perf.data?.me ? <SafeSection label="my numbers"><MyNumbers p={perf.data} /></SafeSection> : null}

      {/* Recently viewed */}
      {recent.length > 0 ? (
        <>
          <SectionLabel icon="clock" text="RECENTLY VIEWED" />
          <Card flat style={{ padding: 0, overflow: "hidden" }}>
            {recent.map((r, i) => (
              <Pressable key={`${r.type}-${r.id}`} accessibilityRole="button" style={[styles.row, i < recent.length - 1 && styles.divider]} onPress={() => router.push(`/m/${r.type === "investor" ? "investors" : "leads"}/${r.id}` as any)}>
                <View style={[styles.avatar, { backgroundColor: palette.violet }]}><Text style={{ color: palette.white, fontWeight: fontWeight.bold, fontSize: 12 }}>{initials(r.name)}</Text></View>
                <Text variant="body" style={{ flex: 1, color: palette.ink }} numberOfLines={1}>{r.name}</Text>
                <Text variant="caption" tone="faint">{r.type === "investor" ? "Client" : "Lead"}</Text>
                <Feather name="chevron-right" size={16} color={palette.faint} />
              </Pressable>
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
    {creates.length ? <FAB label="Create" onPress={() => setCreateOpen(true)} /> : null}
    <BottomSheet visible={createOpen} onClose={() => setCreateOpen(false)} title="Create">
      {creates.map((a, i) => (
        <Pressable
          key={a.key}
          accessibilityRole="button"
          style={[styles.createRow, i < creates.length - 1 && styles.divider]}
          onPress={() => { setCreateOpen(false); router.push(a.route as any); }}
        >
          <View style={styles.quickIcon}><Feather name={a.icon} size={18} color={palette.brand} /></View>
          <Text variant="body" style={{ flex: 1, color: palette.ink, fontWeight: fontWeight.medium }}>{a.label}</Text>
          <Feather name="chevron-right" size={16} color={palette.faint} />
        </Pressable>
      ))}
    </BottomSheet>
    </View>
  );
}

// ── Quick create ──
type CreateAction = { key: string; label: string; icon: React.ComponentProps<typeof Feather>["name"]; route: string };
/** Only the creates the server will accept from this user — each gate is the
 *  capability its POST route checks (logging a call needs a client or lead in view). */
function createActions(caps: string[] | undefined, roles: string[] | undefined): CreateAction[] {
  if (!caps) return [];
  const out: CreateAction[] = [];
  if (hasAnyCap(caps, ["investor.view.all", "investor.view.assigned", "lead.view.all", "lead.view.assigned"])) out.push({ key: "call", label: "Log call", icon: "phone", route: "/m/activities/new" });
  if (hasAnyCap(caps, ["task.edit.all", "task.edit.assigned"])) out.push({ key: "task", label: "New task", icon: "check-square", route: "/m/tasks/new" });
  if (hasAnyCap(caps, ["lead.edit.all", "lead.edit.assigned"])) out.push({ key: "lead", label: "New lead", icon: "trending-up", route: "/m/leads/new" });
  if (hasAnyCap(caps, ["investor.edit.all", "investor.edit.assigned"])) out.push({ key: "client", label: "New client", icon: "user-plus", route: "/m/investors/new" });
  // Booking is the CRM's business-entries rule: these roles may enter business.
  if ((roles ?? []).some((r) => ["owner", "branch_head", "rm", "ops", "back_office"].includes(r))) out.push({ key: "business", label: "Book business", icon: "dollar-sign", route: "/m/business-entries?create=1" });
  if (hasAnyCap(caps, ["investor.edit.all", "investor.edit.assigned"])) out.push({ key: "opportunity", label: "New opportunity", icon: "briefcase", route: "/m/opportunities?new=1" });
  if (hasAnyCap(caps, ["review_meeting.manage.all", "review_meeting.manage.assigned"])) out.push({ key: "meeting", label: "Schedule meeting", icon: "video", route: "/m/review-meetings/new" });
  if (hasAnyCap(caps, ["service_request.manage"])) out.push({ key: "sr", label: "Service request", icon: "life-buoy", route: "/m/service-requests/new" });
  return out;
}

// ── Needs you now ──
/** One urgent queue group (e.g. "SIP bounces"), with its top items inline. */
function UrgentGroup({ g, router }: { g: CommandGroup; router: ReturnType<typeof useRouter> }) {
  const color = toneColor(g.tone);
  const shown = g.items.slice(0, 3);
  return (
    <Card flat style={{ padding: 0, overflow: "hidden", marginBottom: spacing.md, borderLeftWidth: 3, borderLeftColor: color }}>
      <View style={styles.urgentHead}>
        <Feather name={asIcon(featherIcon(g.icon))} size={14} color={color} />
        <Text variant="label" style={{ flex: 1, color: palette.ink }}>{g.label}</Text>
        <View style={[styles.countPill, { backgroundColor: color }]}><Text variant="caption" dense style={{ color: palette.white, fontWeight: fontWeight.bold }}>{g.count}</Text></View>
      </View>
      {shown.map((it, i) => <UrgentRow key={it.itemKey ?? `${g.key}-${i}`} it={it} router={router} />)}
      {g.count > shown.length && g.href ? (
        <Pressable style={styles.moreRow} accessibilityRole="button" onPress={() => { const r = toMobileRoute(g.href!); if (r) router.push(r as any); }}>
          <Text variant="caption" style={{ color: palette.brand, fontWeight: fontWeight.semibold }}>See all {g.count}</Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

function UrgentRow({ it, router }: { it: CommandItem; router: ReturnType<typeof useRouter> }) {
  const open = () => { const r = typeof it.href === "string" ? toMobileRoute(it.href) : null; if (r) router.push(r as any); };
  return (
    <Pressable style={styles.planRow} onPress={open} accessibilityRole="button">
      <View style={{ flex: 1 }}>
        <Text variant="body" numberOfLines={1}>{it.title}</Text>
        <Text variant="secondary" numberOfLines={1}>
          {it.detail ?? it.client?.name ?? ""}{it.ageDays != null && it.ageDays > 0 ? ` · ${it.ageDays}d old` : ""}
        </Text>
      </View>
      {toNumber(it.amount) ? <Text variant="caption" style={{ color: palette.ink, fontWeight: fontWeight.semibold }}>{inr(it.amount)}</Text> : null}
      {/* Call / WhatsApp are logged against the client — without one there is nothing to log to. */}
      <RowActions
        phone={it.client?.id ? it.phone : null}
        onCall={() => startCall({ subjectType: "investor", subjectId: it.client?.id ?? "", name: it.client?.name ?? it.title, phone: it.phone ?? "" })}
        subject={{ type: "investor", id: it.client?.id ?? null, name: it.client?.name, purpose: "Needs attention" }}
      />
    </Pressable>
  );
}

// ── My numbers ──
const BAND_TONE: Record<string, Tone> = { green: "success", amber: "warning", red: "danger" };
/** Only the metrics a salesperson moves — the ops/derived ones are noise here. */
const MY_METRICS = ["mf_business", "insurance_business", "other_business", "new_clients", "converted", "meetings", "activities"];
const perfValue = (k: PerfKpi) => (k.unit === "inr" ? inr(k.actual) : k.unit === "pct" ? `${Math.round(k.actual)}%` : num(k.actual));

function MyNumbers({ p }: { p: MyPerformance }) {
  const me = p.me!;
  const tone = BAND_TONE[me.band] ?? "neutral";
  // Show targeted metrics first; drop untargeted zero rows so the card stays honest and short.
  const kpis = MY_METRICS.map((k) => me.kpis.find((x) => x.key === k)).filter(Boolean) as PerfKpi[];
  const shown = kpis.filter((k) => (k.target ?? 0) > 0 || k.actual > 0);
  const monthLabel = MONTHS_LONG[fromIsoDay(p.from).getMonth()];
  return (
    <>
      <SectionLabel icon="target" text="MY NUMBERS · THIS MONTH" />
      <Card>
        {/* Month — what they're measured on */}
        <View style={styles.perfHead}>
          <Text variant="caption" tone="faint">{monthLabel.toUpperCase()} · KRA SCORE</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
            <StatusPill label={`${me.kraScore}/100`} tone={tone} size="sm" />
            {p.rank && p.outOf && p.outOf > 1 ? <Text variant="caption" tone="muted">#{p.rank} of {p.outOf}</Text> : null}
          </View>
        </View>
        {shown.length === 0 ? (
          <Text variant="caption" tone="muted">No activity booked this month yet.</Text>
        ) : (
          shown.map((k) => <PerfRow key={k.key} k={k} />)
        )}
        {shown.every((k) => !k.target) ? (
          <Text variant="caption" tone="faint" style={{ marginTop: spacing.sm }}>No targets set — ask your admin to set them for progress bars.</Text>
        ) : null}
      </Card>
    </>
  );
}

function PerfRow({ k }: { k: PerfKpi }) {
  const hasTarget = (k.target ?? 0) > 0;
  const pct = hasTarget ? Math.min(100, Math.round((k.actual / k.target!) * 100)) : 0;
  const tone: Tone = !hasTarget ? "neutral" : pct >= 75 ? "success" : pct >= 50 ? "warning" : "danger";
  return (
    <View style={{ marginTop: spacing.md }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text variant="caption" tone="muted" numberOfLines={1} style={{ flex: 1 }}>{k.label}</Text>
        <Text variant="caption" style={{ color: palette.ink, fontWeight: fontWeight.semibold }}>
          {perfValue(k)}{hasTarget ? <Text variant="caption" tone="faint"> / {k.unit === "inr" ? inr(k.target!) : num(k.target)}</Text> : null}
        </Text>
      </View>
      {hasTarget ? (
        <View style={styles.barTrack}><View style={[styles.barFill, { width: `${pct}%`, backgroundColor: toneColors(tone).fg }]} /></View>
      ) : null}
    </View>
  );
}

// ── Week strip ──
/** One day: weekday, date, and a dot per kind of thing scheduled (meeting /
 *  follow-up / task). Selected day is filled; today keeps a ring when unselected. */
function DayChip({ a, selected, today, onPress }: { a: AgendaDay; selected: boolean; today: boolean; onPress: () => void }) {
  const d = fromIsoDay(a.date);
  const kinds = (["meetings", "followups", "tasks"] as const).filter((k) => a[k] > 0);
  const total = a.meetings + a.followups + a.tasks;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${WEEKDAYS[d.getDay()]} ${d.getDate()}, ${total} item${total === 1 ? "" : "s"}`}
      style={[styles.dayChip, selected && styles.dayChipOn, !selected && today && styles.dayChipToday]}
    >
      <Text variant="caption" style={{ color: selected ? palette.onBrandMuted : palette.faint }}>{WEEKDAYS[d.getDay()]}</Text>
      <Text style={[styles.dayNum, { color: selected ? palette.white : palette.ink }]}>{d.getDate()}</Text>
      <View style={styles.dotRow}>
        {kinds.length > 0
          ? kinds.map((k) => <View key={k} style={[styles.dot, { backgroundColor: selected ? palette.white : DOT_COLORS[k] }]} />)
          : <View style={[styles.dot, { backgroundColor: "transparent" }]} />}
      </View>
    </Pressable>
  );
}

// ── Rows ──
function MeetingRow({ m, onOpen }: { m: DayMeeting; onOpen: () => void }) {
  const t = timeLabel(m.at);
  const subjectType = m.investor_id ? "investor" : "lead";
  const subjectId = m.investor_id ?? m.lead_id ?? "";
  return (
    <Pressable style={styles.planRow} onPress={onOpen} accessibilityRole="button">
      <View style={[styles.roundIcon, { backgroundColor: palette.brandLight }]}><Feather name="video" size={16} color={palette.brand} /></View>
      <View style={{ flex: 1 }}>
        <Text variant="body" numberOfLines={1}>{m.subject || titleCase(m.meeting_type) || "Meeting"}</Text>
        <Text variant="secondary" numberOfLines={1}>{t ? `${t} · ` : ""}{m.client_name ?? "—"}{m.meeting_mode ? ` · ${titleCase(m.meeting_mode)}` : ""}</Text>
      </View>
      <RowActions phone={subjectId ? m.phone : null} onCall={() => startCall({ subjectType, subjectId, name: m.client_name ?? "Client", phone: m.phone ?? "" })} subject={{ type: subjectType, id: subjectId, name: m.client_name, purpose: "Meeting" }} />
    </Pressable>
  );
}

function FollowupRow({ f, onOpen }: { f: DayFollowup; onOpen: () => void }) {
  return (
    <Pressable style={styles.planRow} onPress={onOpen} accessibilityRole="button">
      <View style={[styles.roundIcon, { backgroundColor: f.overdue ? toneColors("danger").bg : palette.warningBg }]}><Feather name="corner-up-right" size={16} color={f.overdue ? toneColors("danger").fg : palette.warning} /></View>
      <View style={{ flex: 1 }}>
        <Text variant="body" numberOfLines={1}>{f.name ?? "Lead"}</Text>
        <Text variant="secondary" numberOfLines={1} style={f.overdue ? { color: toneColors("danger").fg } : undefined}>
          {f.overdue ? "Overdue" : "Follow-up due"}{f.stage ? ` · ${titleCase(f.stage)}` : ""}
        </Text>
      </View>
      <RowActions phone={f.phone} onCall={() => startCall({ subjectType: "lead", subjectId: f.id, name: f.name ?? "Lead", phone: f.phone ?? "" })} subject={{ type: "lead", id: f.id, name: f.name, purpose: "Follow-up" }} />
    </Pressable>
  );
}

function TaskRow({ t, busy, onDone, onOpen }: { t: DayTask; busy: boolean; onDone: () => void; onOpen: () => void }) {
  const queued = useOfflineQueue(s => s.items.find(w => w.path === `/api/tasks/${t.id}` && (w.body as any)?.status === "completed"));
  return (
    <View style={styles.planRow}>
      <Pressable onPress={onDone} disabled={busy || !!queued} style={{ minWidth: 48, minHeight: 48, justifyContent: "center", alignItems: "center" }} accessibilityRole="button" accessibilityLabel={`Mark "${t.title ?? "task"}" done`}><Feather name="circle" size={22} color={palette.faint} /></Pressable>
      <Pressable style={{ flex: 1, minHeight: 44, justifyContent: "center" }} onPress={onOpen} accessibilityRole="button">
        <Text variant="body" numberOfLines={1}>{t.title ?? "Task"}</Text>
        <Text variant="secondary" numberOfLines={1} style={t.overdue ? { color: toneColors("danger").fg } : undefined}>
          {queued ? (queued.status === "failed" ? "Completion needs review in Sync" : "Completion saved on phone · Sync pending") : t.overdue ? "Overdue" : timeLabel(t.due_at) || "Due"}
        </Text>
      </Pressable>
      {t.priority ? <StatusPill label={titleCase(t.priority)} tone={PRIORITY_TONE[t.priority] ?? "neutral"} size="sm" dot={t.priority === "urgent" || t.priority === "high"} /> : null}
    </View>
  );
}

function RowActions({ phone, onCall, subject }: { phone?: string | null; onCall: () => void; subject?: { type: "investor" | "lead"; id: string | null; name?: string | null; purpose?: string } }) {
  if (!phone) return <Feather name="chevron-right" size={16} color={palette.faint} />;
  return (
    <View style={{ flexDirection: "row", gap: spacing.sm }}>
      <Pressable onPress={onCall} hitSlop={6} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel={`Call ${subject?.name ?? "client"}`}><Feather name="phone" size={15} color={palette.brand} /></Pressable>
      <Pressable onPress={() => openWa(phone, "", subject)} hitSlop={6} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel={`WhatsApp ${subject?.name ?? "client"}`}><Feather name="message-circle" size={15} color={palette.success} /></Pressable>
    </View>
  );
}

// ── Small helpers ──
function Stat({ label, value }: { label: string; value: string }) {
  return <View style={{ flex: 1, alignItems: "center" }}><Text style={{ fontSize: 16, fontWeight: fontWeight.bold }} numberOfLines={1}>{value}</Text><Text variant="caption" tone="muted" numberOfLines={1}>{label}</Text></View>;
}
/** A section title with its icon in a small tinted circle — each section its own colour. */
const SECTION_TONE: Record<string, Tone> = { sun: "warning", calendar: "info", gift: "violet", clock: "neutral", target: "success" };
function SectionLabel({ icon, text, tone }: { icon: string; text: string; tone?: Tone }) {
  const c = toneColors(tone ?? SECTION_TONE[icon] ?? "brand");
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.xl, marginBottom: spacing.sm }}>
      <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: c.bg, alignItems: "center", justifyContent: "center" }}>
        <Feather name={asIcon(icon)} size={13} color={c.fg} />
      </View>
      <Text variant="caption" style={{ letterSpacing: 0.6, color: palette.ink70, fontWeight: fontWeight.semibold }}>{text}</Text>
    </View>
  );
}
function PlanGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card flat style={{ padding: 0, overflow: "hidden", marginBottom: spacing.md }}>
      <Text variant="label" tone="muted" style={styles.groupTitle}>{title}</Text>
      {children}
    </Card>
  );
}

/** Something waits on my decision — claims, leave, task sign-offs. Hidden at zero. */
function ApprovalsBanner() {
  const router = useRouter();
  const q = useApprovals();
  const n = q.data?.items.length ?? 0;
  if (!n) return null;
  const tc = toneColors("warning");
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push("/m/approvals" as any)} style={[styles.approvals, { backgroundColor: tc.bg, borderColor: tc.fg + "33" }]}>
      <View style={[styles.roundIcon, { backgroundColor: palette.surface }]}><Feather name="check-circle" size={18} color={tc.fg} /></View>
      <Text style={{ flex: 1, fontWeight: fontWeight.semibold, color: palette.ink }}>{n} {n === 1 ? "approval waits" : "approvals wait"} on you</Text>
      <Feather name="chevron-right" size={18} color={tc.fg} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  approvals: { flexDirection: "row", alignItems: "center", gap: spacing.md, marginTop: spacing.lg, padding: spacing.md, borderRadius: radius.lg, borderWidth: 1 },
  clockBanner: { flexDirection: "row", alignItems: "center", gap: spacing.md, marginTop: spacing.lg, backgroundColor: palette.successBg, borderRadius: radius.md, padding: spacing.md },
  clockIcon: { width: 38, height: 38, borderRadius: radius.pill, backgroundColor: palette.surface, alignItems: "center", justifyContent: "center" },
  createRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56, paddingVertical: spacing.sm },
  quickIcon: { width: 38, height: 38, borderRadius: radius.pill, backgroundColor: palette.brandLight, alignItems: "center", justifyContent: "center" },
  hero: { fontSize: 34, fontWeight: fontWeight.bold, letterSpacing: -0.5, marginTop: 4 },
  statRow: { flexDirection: "row", alignItems: "center", marginTop: spacing.lg, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
  vline: { width: StyleSheet.hairlineWidth, height: 28, backgroundColor: palette.line },
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.md },
  stripHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: spacing.xl, marginBottom: spacing.sm },
  urgentHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xs },
  countPill: { minWidth: 20, height: 20, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
  moreRow: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.lineSoft },
  statRow2: { flexDirection: "row", alignItems: "center" },
  perfHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  barTrack: { height: 5, borderRadius: 3, backgroundColor: palette.surfaceSunken, marginTop: 5, overflow: "hidden" },
  barFill: { height: 5, borderRadius: 3 },
  // Bleed the strip past the Screen's padding so it reads as a full-width rail.
  stripBleed: { marginHorizontal: -spacing.lg },
  strip: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: 2 },
  dayChip: { width: 52, alignItems: "center", gap: 2, paddingVertical: spacing.sm, borderRadius: radius.md, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.line },
  dayChipOn: { backgroundColor: palette.brand, borderColor: palette.brand },
  dayChipToday: { borderColor: palette.brand },
  dayNum: { fontSize: 17, fontWeight: fontWeight.bold },
  dotRow: { flexDirection: "row", gap: 3, height: 5, alignItems: "center" },
  dot: { width: 5, height: 5, borderRadius: 3 },
  attnChip: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 36, borderRadius: radius.pill, paddingHorizontal: spacing.md, paddingVertical: 6 },
  roundIcon: { width: 36, height: 36, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  groupTitle: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xs },
  // Caps the day's task list to ~4 rows before it scrolls internally, so a big
  // backlog can't push the rest of Home (numbers, touchpoints) off-screen.
  tasksScroll: { maxHeight: 260 },
  planRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md, paddingHorizontal: spacing.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.lineSoft },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md, paddingHorizontal: spacing.lg },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.line },
  avatar: { width: 32, height: 32, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  iconBtn: { width: 40, height: 40, borderRadius: radius.pill, backgroundColor: palette.surfaceSunken, alignItems: "center", justifyContent: "center" },
  wishBtn: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 40, backgroundColor: palette.success, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
});
