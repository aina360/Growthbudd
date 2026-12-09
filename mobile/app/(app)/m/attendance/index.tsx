/**
 * Attendance — clock in / out of the work day, with a live running timer, a
 * GPS stamp (a field team never sees an office, so "where" is the honest part of
 * "when"), a month summary and recent history. Managers get a Team tab.
 *
 * As the CRM keeps it: a day holds several sessions (out for a client meeting,
 * back in), so the timer is the closed sessions plus the one running since the
 * last clock-in; the seed's "absent" reads "Not clocked in" until the work day
 * ends; my own rows and the team's today are fetched as such (the whole-firm
 * list ran out after a few days in a firm of 20+).
 */

import { SectionHeading } from "../../../../src/components/ui/SectionHeading";
import React from "react";
import { View, Pressable, StyleSheet, ActivityIndicator, Linking } from "react-native";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { Screen } from "../../../../src/components/ui/Screen";
import { Card } from "../../../../src/components/ui/Card";
import { Text } from "../../../../src/components/ui/Text";
import { Chip } from "../../../../src/components/ui/Chip";
import { StatusPill } from "../../../../src/components/ui/StatusPill";
import { Skeleton } from "../../../../src/components/ui/Skeleton";
import { ScreenHeader } from "../../../../src/components/ui/ScreenHeader";
import {
  useAttendance, useAttendanceSettings, useClock, findDay, isoDay, durationLabel, timeLabel,
  totalMinutes, isClockedIn, notClockedInYet, statusLabel, type AttendanceRow,
} from "../../../../src/features/attendance/api";
import { getPunchLocation, LOCATION_PROBLEM, mapUrl } from "../../../../src/features/attendance/location";
import { useMe } from "../../../../src/api/me";
import { toast } from "../../../../src/lib/toast";
import { fmtDate, titleCase } from "../../../../src/lib/format";
import { spacing, palette, radius, fontWeight } from "../../../../src/theme/tokens";
import { toneColors } from "../../../../src/theme";
import { ErrorState } from "../../../../src/components/states";
import { errorMessage } from "../../../../src/lib/errors";

const MANAGER_ROLES = ["owner", "branch_head"];

export default function Attendance() {
  const me = useMe();
  const isManagerRole = (me.data?.user?.roles ?? []).some((r) => MANAGER_ROLES.includes(r));
  const today = isoDay(new Date());
  const from = isoDay(new Date(Date.now() - 62 * 864e5));
  const { data: mineData, isLoading, isRefetching, refetch, isError, error } = useAttendance({ employee: "me", from });
  const team = useAttendance({ date: today, limit: 500 }, isManagerRole);
  const settings = useAttendanceSettings();
  const workEnd = settings.data?.workEnd;
  const clock = useClock();
  const router = useRouter();
  const [tab, setTab] = React.useState<"me" | "team">("me");
  const [busy, setBusy] = React.useState(false);

  // Re-render every 30s so the running timer stays honest.
  const [, tick] = React.useState(0);
  React.useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  const userId = me.data?.user?.id;
  const isManager = isManagerRole;
  const todayRow = findDay(mineData, userId, today);
  const mine = mineData ?? [];

  const clockedIn = isClockedIn(todayRow);
  const doneForDay = !!todayRow?.clock_in_at && !clockedIn;
  const backIn = clockedIn && todayRow?.last_punch_kind === "in" && !!todayRow?.last_punch_at && todayRow.last_punch_at !== todayRow.clock_in_at;
  const todayStatus = todayRow ? statusLabel(todayRow, workEnd) : null;

  // Location is recorded with every punch. If it can't be read, the screen
  // says why and asks — never a silent punch without one. A firm that requires
  // location (Attendance settings) gets no "without location" option.
  const requireGeo = settings.data?.requireGeo === true;
  const [locating, setLocating] = React.useState(false);
  const [locProblem, setLocProblem] = React.useState<{ action: "in" | "out"; text: string } | null>(null);

  const send = (action: "in" | "out", loc: { lat: number; lng: number } | null) => {
    clock.mutate(
      { action, ...(loc ? { lat: loc.lat, lng: loc.lng } : {}) },
      {
        onSuccess: (r) => {
          if (r?.error) return toast.error(r.error);
          setLocProblem(null);
          toast.success(action === "in" ? (loc ? "Clocked in · location recorded" : "Clocked in") : (loc ? "Clocked out · location recorded" : "Clocked out"));
        },
        // The failure itself ("You're already clocked in.") is the global
        // mutation toast — a second one here showed it twice.
        onSettled: () => setBusy(false),
      }
    );
  };

  const punch = async (action: "in" | "out") => {
    if (busy || clock.isPending) return;
    setBusy(true);
    setLocating(true);
    setLocProblem(null);
    const loc = await getPunchLocation();
    setLocating(false);
    if (loc.ok) return send(action, loc);
    setBusy(false);
    setLocProblem({ action, text: LOCATION_PROBLEM[loc.reason] });
  };

  const punchWithoutLocation = () => {
    if (!locProblem || busy || clock.isPending) return;
    setBusy(true);
    send(locProblem.action, null);
  };

  // This month, from my rows.
  const monthPrefix = today.slice(0, 7);
  const monthRows = mine.filter((r) => String(r.attendance_date).slice(0, 7) === monthPrefix);
  const daysPresent = monthRows.filter((r) => r.status === "present").length;
  const monthMins = totalMinutes(monthRows);

  // Team today (managers): who is in, and who has not clocked in yet.
  const teamRows = team.data ?? [];
  const teamIn = teamRows.filter((r) => !!r.clock_in_at);
  const teamNotIn = teamRows.filter((r) => !r.clock_in_at && (notClockedInYet(r, workEnd) || r.status === "absent"));

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader title="Attendance" subtitle={fmtDate(today)} />
      <Screen scroll padded onRefresh={() => { refetch(); team.refetch(); }} refreshing={isRefetching} contentStyle={{ paddingTop: spacing.lg, paddingBottom: spacing["3xl"] }}>
        {isLoading || me.isLoading ? (
          <Card><Skeleton width="50%" height={18} /><Skeleton width="100%" height={56} style={{ marginTop: 12 }} /></Card>
        ) : isError && !mineData ? (
          <ErrorState message={errorMessage(error, "Couldn't load your attendance.")} onRetry={() => refetch()} />
        ) : (
          <>
            {/* Today — the clock */}
            <Card>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Text variant="caption" tone="faint">TODAY</Text>
                {todayStatus ? <StatusPill label={todayStatus.label} tone={todayStatus.tone} size="sm" /> : null}
              </View>

              <Text style={styles.timer}>{clockedIn || doneForDay ? durationLabel(todayRow) : "Not started"}</Text>
              <Text variant="caption" tone="muted">
                {clockedIn
                  ? backIn ? `Back in since ${timeLabel(todayRow?.last_punch_at)} · first in ${timeLabel(todayRow?.clock_in_at)}` : "Working since " + timeLabel(todayRow?.clock_in_at)
                  : doneForDay ? `${timeLabel(todayRow?.clock_in_at)} → ${timeLabel(todayRow?.clock_out_at)}` : "Clock in to start your day"}
              </Text>

              {/* The button. Clocking out is not the end of the day: someone back
                  from a client meeting clocks in again, and every punch is logged. */}
              {doneForDay ? (
                <View style={[styles.doneBox, { backgroundColor: toneColors("success").bg }]}>
                  <Feather name="check-circle" size={16} color={toneColors("success").fg} />
                  <Text variant="body" style={{ color: toneColors("success").fg, fontWeight: fontWeight.semibold }}>Clocked out — {durationLabel(todayRow)} today</Text>
                </View>
              ) : null}
              {(
                <Pressable
                  style={[styles.punchBtn, { backgroundColor: clockedIn ? toneColors("danger").fg : toneColors("success").fg }, busy && { opacity: 0.6 }]}
                  onPress={() => punch(clockedIn ? "out" : "in")}
                  disabled={busy || clock.isPending}
                  accessibilityRole="button"
                  accessibilityLabel={clockedIn ? "Clock out" : "Clock in"}
                >
                  {locating ? (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
                      <ActivityIndicator color={palette.white} />
                      <Text style={styles.punchTxt}>Getting your location…</Text>
                    </View>
                  ) : busy || clock.isPending ? (
                    <ActivityIndicator color={palette.white} />
                  ) : (
                    <>
                      <Feather name={clockedIn ? "log-out" : "log-in"} size={18} color={palette.white} />
                      <Text style={styles.punchTxt}>{clockedIn ? "Clock out" : "Clock in"}</Text>
                    </>
                  )}
                </Pressable>
              )}

              {locProblem ? (
                <View style={styles.locWarn}>
                  <View style={{ flexDirection: "row", gap: spacing.sm }}>
                    <Feather name="map-pin" size={16} color={toneColors("warning").fg} style={{ marginTop: 2 }} />
                    <Text variant="body" style={{ flex: 1, color: palette.ink }}>{locProblem.text}</Text>
                  </View>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.lg, marginTop: spacing.sm }}>
                    <Pressable accessibilityRole="button" style={styles.linkBtn} onPress={() => punch(locProblem.action)}>
                      <Text tone="brand" style={{ fontWeight: fontWeight.semibold }}>Try again</Text>
                    </Pressable>
                    {requireGeo ? null : (
                      <Pressable accessibilityRole="button" style={styles.linkBtn} onPress={punchWithoutLocation}>
                        <Text tone="muted">{locProblem.action === "in" ? "Clock in" : "Clock out"} without location</Text>
                      </Pressable>
                    )}
                  </View>
                  {requireGeo ? <Text variant="caption" tone="muted" style={{ marginTop: 4 }}>Your firm requires location for attendance.</Text> : null}
                </View>
              ) : null}

              {todayRow?.clock_in_at ? (
                <View style={{ marginTop: spacing.md, gap: 2 }}>
                  <PunchPlace label="Clock-in" lat={todayRow.clock_in_lat} lng={todayRow.clock_in_lng} />
                  {todayRow.clock_out_at ? <PunchPlace label="Clock-out" lat={todayRow.clock_out_lat} lng={todayRow.clock_out_lng} /> : null}
                </View>
              ) : null}
            </Card>

            {/* This month */}
            <SectionLabel icon="calendar" text={`THIS MONTH`} />
            <Card flat>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Metric label="Days present" value={monthRows.length ? String(daysPresent) : "—"} />
                <View style={styles.vline} />
                <Metric label="Hours logged" value={monthMins > 0 ? `${Math.floor(monthMins / 60)}h` : "—"} />
                <View style={styles.vline} />
                <Metric label="Avg / day" value={daysPresent > 0 && monthMins > 0 ? `${Math.round(monthMins / daysPresent / 60 * 10) / 10}h` : "—"} />
              </View>
            </Card>

            {/* Tabs (team only for managers) */}
            {isManager ? (
              <View style={styles.chips}>
                <Chip label="My history" selected={tab === "me"} onPress={() => setTab("me")} />
                <Chip label={`Team today (${teamIn.length})`} selected={tab === "team"} onPress={() => setTab("team")} />
              </View>
            ) : null}

            {tab === "team" && isManager ? (
              <>
                <SectionLabel icon="users" text="WHO'S IN TODAY" />
                <Card flat style={{ padding: 0, overflow: "hidden" }}>
                  {teamIn.length === 0 ? (
                    <View style={{ padding: spacing.lg }}><Text variant="body" tone="muted">Nobody has clocked in yet today.</Text></View>
                  ) : (
                    teamIn.map((r, i) => (
                      <View key={r.id} style={[styles.row, i < teamIn.length - 1 && styles.divider]}>
                        <View style={{ flex: 1 }}>
                          <Text variant="body" numberOfLines={1}>{r.employee_name ?? "—"}</Text>
                          <Text variant="caption" tone="muted">{timeLabel(r.clock_in_at)}{isClockedIn(r) ? " · in now" : r.clock_out_at ? ` → ${timeLabel(r.clock_out_at)}` : ""}</Text>
                        </View>
                        <Text variant="caption" style={{ color: palette.ink, fontWeight: fontWeight.semibold }}>{durationLabel(r)}</Text>
                      </View>
                    ))
                  )}
                </Card>
                {team.isError ? (
                  <Card flat style={{ marginTop: spacing.md }}><Text variant="body" tone="muted">Couldn't load the team's day.</Text></Card>
                ) : null}
                {teamNotIn.length ? (
                  <>
                    <SectionLabel icon="user-x" text={`NOT CLOCKED IN (${teamNotIn.length})`} />
                    <Card flat>
                      <Text variant="body" tone="muted">{teamNotIn.map((r) => r.employee_name ?? "—").join(", ")}</Text>
                    </Card>
                  </>
                ) : null}
              </>
            ) : (
              <>
                <SectionLabel icon="clock" text="RECENT DAYS" />
                <Card flat style={{ padding: 0, overflow: "hidden" }}>
                  {mine.length === 0 ? (
                    <View style={{ padding: spacing.lg }}><Text variant="body" tone="muted">No attendance recorded yet.</Text></View>
                  ) : (
                    mine.slice(0, 20).map((r, i, arr) => <DayRow key={r.id} r={r} last={i === arr.length - 1} workEnd={workEnd} />)
                  )}
                </Card>
              </>
            )}
          </>
        )}
      </Screen>
    </View>
  );
}

function DayRow({ r, last, workEnd }: { r: AttendanceRow; last: boolean; workEnd?: string }) {
  const st = statusLabel(r, workEnd);
  return (
    <View style={[styles.row, !last && styles.divider]}>
      <View style={{ flex: 1 }}>
        <Text variant="body">{fmtDate(r.attendance_date)}</Text>
        <Text variant="caption" tone="muted">
          {r.clock_in_at ? `${timeLabel(r.clock_in_at)}${r.clock_out_at ? ` → ${timeLabel(r.clock_out_at)}` : " · no clock-out"}` : "—"}
        </Text>
      </View>
      {st ? <StatusPill label={st.label} tone={st.tone} size="sm" dot={false} /> : null}
      <Text variant="caption" style={{ color: palette.ink, fontWeight: fontWeight.semibold, minWidth: 52, textAlign: "right" }}>{durationLabel(r)}</Text>
    </View>
  );
}

/** Where a punch was made: a map link, or plainly "not recorded". */
function PunchPlace({ label, lat, lng }: { label: string; lat: unknown; lng: unknown }) {
  const url = mapUrl(lat, lng);
  return (
    <Pressable
      accessibilityRole={url ? "link" : undefined}
      disabled={!url}
      onPress={() => { if (url) Linking.openURL(url).catch(() => {}); }}
      style={styles.geoRow}
    >
      <Feather name="map-pin" size={12} color={url ? palette.brand : palette.faint} />
      <Text variant="caption" style={{ color: url ? palette.brand : palette.muted }}>
        {label} location {url ? "· view on map" : "not recorded"}
      </Text>
    </Pressable>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <View style={{ flex: 1, alignItems: "center" }}><Text style={{ fontSize: 18, fontWeight: fontWeight.bold }} numberOfLines={1}>{value}</Text><Text variant="caption" tone="muted" numberOfLines={1}>{label}</Text></View>;
}
function SectionLabel({ icon, text }: { icon: any; text: string }) {
  return <SectionHeading text={text} icon={icon} />;
}

const styles = StyleSheet.create({
  locWarn: { marginTop: spacing.md, padding: spacing.md, borderRadius: radius.md, backgroundColor: toneColors("warning").bg },
  linkBtn: { minHeight: 44, justifyContent: "center" },
  timer: { fontSize: 34, fontWeight: fontWeight.bold, letterSpacing: -0.6, marginTop: 6 },
  punchBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm, borderRadius: radius.md, minHeight: 56, paddingVertical: spacing.lg, marginTop: spacing.lg },
  punchTxt: { color: palette.white, fontWeight: fontWeight.bold, fontSize: 16 },
  doneBox: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm, borderRadius: radius.md, paddingVertical: spacing.lg, marginTop: spacing.lg },
  geoRow: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 32 },
  vline: { width: StyleSheet.hairlineWidth, height: 28, backgroundColor: palette.line },
  chips: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.xl },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md, paddingHorizontal: spacing.lg },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.line },
});
