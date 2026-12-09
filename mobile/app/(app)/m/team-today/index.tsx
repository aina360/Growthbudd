/**
 * Team today — for a manager: who has clocked in, calls logged, meetings
 * (met / set), overdue tasks and leads touched, per person. Sorted by who
 * needs a nudge first; a zero is faint, overdue is red.
 */
import React from "react";
import { View, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import { Screen } from "../../../../src/components/ui/Screen";
import { ScreenHeader } from "../../../../src/components/ui/ScreenHeader";
import { Card } from "../../../../src/components/ui/Card";
import { Text } from "../../../../src/components/ui/Text";
import { Skeleton } from "../../../../src/components/ui/Skeleton";
import { Segmented } from "../../../../src/components/ui/Segmented";
import { EmptyState } from "../../../../src/components/states";
import { fmtTime, initials } from "../../../../src/lib/format";
import { useTeamToday, sortTeam, type TeamSort } from "../../../../src/features/team/today";
import { palette, spacing, radius, fontWeight } from "../../../../src/theme/tokens";
import { toneColors, type Tone } from "../../../../src/theme";

type Icon = React.ComponentProps<typeof Feather>["name"];

function Tile({ icon, tone, label, value }: { icon: Icon; tone: Tone; label: string; value: string }) {
  const tc = toneColors(tone);
  return (
    <View style={[styles.tile, { backgroundColor: tc.bg }]}>
      <Feather name={icon} size={14} color={tc.fg} />
      <Text style={{ fontSize: 20, fontWeight: fontWeight.bold, color: palette.ink }}>{value}</Text>
      <Text variant="caption" style={{ color: tc.fg }} numberOfLines={1}>{label}</Text>
    </View>
  );
}

function Count({ n, label, alarm }: { n: number; label: string; alarm?: boolean }) {
  const color = n === 0 ? palette.faint : alarm ? toneColors("danger").fg : palette.ink;
  return (
    <View style={{ alignItems: "center", minWidth: 48 }}>
      <Text style={{ fontWeight: fontWeight.bold, color }}>{n}</Text>
      <Text variant="caption" tone="faint">{label}</Text>
    </View>
  );
}

export default function TeamToday() {
  const q = useTeamToday();
  const [sort, setSort] = React.useState<TeamSort>("overdue");
  const d = q.data;
  const rows = d ? sortTeam(d.people, sort) : [];
  const title = d?.scope === "firm" ? "Firm today" : d?.scope === "branch" ? "Branch today" : "Team today";

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader title={title} subtitle={d ? `${d.totals.people} people` : undefined} />
      <Screen scroll padded onRefresh={() => q.refetch()} refreshing={q.isRefetching} contentStyle={{ paddingTop: spacing.lg, paddingBottom: spacing["3xl"] }}>
        {q.isLoading ? (
          <Card><Skeleton width="50%" height={14} /><Skeleton width="80%" height={12} style={{ marginTop: 8 }} /></Card>
        ) : q.isError ? (
          <EmptyState icon="alert-circle" title="Couldn't load your team" actionLabel="Try again" onAction={() => q.refetch()} />
        ) : !d || d.people.length === 0 ? (
          <EmptyState icon="users" title="Nobody reports to you yet" />
        ) : (
          <>
            <View style={styles.tiles}>
              <Tile icon="log-in" tone="success" label="Clocked in" value={`${d.totals.clockedIn}/${d.totals.people}`} />
              <Tile icon="phone-call" tone="brand" label="Calls" value={String(d.totals.calls)} />
              <Tile icon="calendar" tone="info" label="Met / set" value={`${d.totals.met}/${d.totals.meetings}`} />
              <Tile icon="alert-triangle" tone={d.totals.overdue ? "danger" : "neutral"} label="Overdue" value={String(d.totals.overdue)} />
            </View>

            <View style={{ marginTop: spacing.lg }}>
              <Segmented<TeamSort>
                options={[{ key: "overdue", label: "Most overdue" }, { key: "calls", label: "Fewest calls" }, { key: "name", label: "Name" }]}
                value={sort}
                onChange={setSort}
              />
            </View>

            {rows.map((p) => {
              const tone: Tone = p.overdue > 0 ? "danger" : p.clockedIn ? "success" : "neutral";
              const tc = toneColors(tone);
              return (
                <Card key={p.id} flat style={{ ...styles.card, borderLeftColor: tc.fg }}>
                  <View style={styles.head}>
                    <View style={[styles.avatar, { backgroundColor: tc.bg }]}><Text style={{ color: tc.fg, fontWeight: fontWeight.bold, fontSize: 13 }}>{initials(p.name)}</Text></View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={{ fontWeight: fontWeight.semibold }}>{p.name}</Text>
                      <Text variant="caption" tone={p.clockedIn ? "muted" : "faint"}>{p.clockedIn ? `In at ${fmtTime(p.clockedIn)}` : "Not clocked in"}</Text>
                    </View>
                  </View>
                  <View style={styles.counts}>
                    <Count n={p.calls} label="calls" />
                    <Count n={p.met} label={`met/${p.meetings}`} />
                    <Count n={p.leads} label="leads" />
                    <Count n={p.overdue} label="overdue" alarm />
                  </View>
                </Card>
              );
            })}
          </>
        )}
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  tile: { flexGrow: 1, flexBasis: "45%", borderRadius: radius.lg, padding: spacing.md, gap: 2 },
  card: { marginTop: spacing.md, borderLeftWidth: 3, padding: spacing.md },
  head: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  counts: { flexDirection: "row", justifyContent: "space-between", marginTop: spacing.md, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.lineSoft },
});
