/**
 * One Academy track: its lessons with your marks (passed · started · not
 * started), each lesson's minutes, video and best quiz score; the certificate
 * once every quiz is passed; or, for a track still being written, its lesson
 * titles.
 */

import React, { useState } from "react";
import { View, Pressable, StyleSheet } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { Screen } from "../../components/ui/Screen";
import { Card } from "../../components/ui/Card";
import { Text } from "../../components/ui/Text";
import { Button } from "../../components/ui/Button";
import { StatusPill } from "../../components/ui/StatusPill";
import { Skeleton } from "../../components/ui/Skeleton";
import { EmptyState, ErrorState } from "../../components/states";
import { toast } from "../../lib/toast";
import { errorMessage } from "../../lib/errors";
import { palette, spacing, radius, fontWeight } from "../../theme/tokens";
import { useAcademy, downloadCertificate } from "./api";
import { LessonMark, ProgressRing } from "./parts";

export function TrackScreen() {
  const router = useRouter();
  const { trackKey } = useLocalSearchParams<{ trackKey: string }>();
  const { data, isLoading, isError, error, refetch, isRefetching } = useAcademy();
  const [busy, setBusy] = useState(false);
  const track = data?.tracks.find((t) => t.key === trackKey);
  const cert = data?.certificates.find((c) => c.trackKey === trackKey);

  const download = async () => {
    if (busy || !track) return;
    setBusy(true);
    try {
      await downloadCertificate(track.key);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  let body: React.ReactNode;
  if (isError && !data) body = <ErrorState message={(error as Error)?.message} onRetry={refetch} />;
  else if (isLoading || !data) body = <View style={{ padding: spacing.lg, gap: spacing.sm }}><Skeleton width="100%" height={56} /><Skeleton width="100%" height={56} /><Skeleton width="100%" height={56} /></View>;
  else if (!track) body = <EmptyState icon="book-open" title="Track not found" />;
  else {
    body = (
      <Screen scroll padded onRefresh={refetch} refreshing={isRefetching} contentStyle={{ paddingTop: spacing.lg, paddingBottom: spacing["3xl"], gap: spacing.lg }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
          <View style={{ flex: 1, alignItems: "flex-start" }}>
            <StatusPill size="sm" dot={false} label={track.audience} tone="neutral" />
          </View>
          {track.lessons.length > 0 ? <ProgressRing done={track.stats.passed} total={track.stats.total} size={52} /> : null}
        </View>

        {cert ? (
          <View style={styles.cert}>
            <Feather name="award" size={22} color={palette.warning} />
            <View style={{ flex: 1 }}>
              <Text variant="body" style={{ color: palette.ink, fontWeight: fontWeight.medium }}>Certificate earned</Text>
              <Text variant="caption" tone="muted">Average score {cert.scorePct}% · No. {cert.code}</Text>
            </View>
            <Button label="Download" size="sm" loading={busy} onPress={download} />
          </View>
        ) : null}

        {track.lessons.length > 0 ? (
          <Card flat style={{ padding: 0, overflow: "hidden" }}>
            {track.lessons.map((l, i) => {
              const p = data.progress[l.key];
              return (
                <Pressable
                  key={l.slug}
                  accessibilityRole="button"
                  onPress={() => router.push(`/m/academy/${track.key}/${l.slug}` as any)}
                  style={({ pressed }) => [styles.row, i < track.lessons.length - 1 && styles.divider, pressed && { backgroundColor: palette.surfaceSunken }]}
                >
                  <View style={{ paddingTop: 2 }}><LessonMark p={p} /></View>
                  <Text variant="body" style={{ flex: 1, color: palette.ink, fontWeight: fontWeight.medium }}>
                    <Text tone="muted">{i + 1}. </Text>{l.title}
                  </Text>
                  <View style={{ alignItems: "flex-end", gap: 2 }}>
                    <Text variant="caption" tone="muted">{l.minutes} min{l.video ? " · Video" : ""}</Text>
                    {p?.quizBestPct != null ? (
                      <Text variant="caption" style={{ color: p.quizBestPct >= data.passPct ? palette.success : palette.warning }}>Quiz {p.quizBestPct}%</Text>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </Card>
        ) : (
          <Card flat>
            <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.md }}>
              <StatusPill size="sm" dot={false} label="Coming soon" tone="neutral" />
              <Text variant="caption" tone="muted">Lessons being prepared</Text>
            </View>
            {track.upcoming.map((t, i) => (
              <Text key={t} variant="secondary" style={{ marginBottom: 4 }}>{i + 1}. {t}</Text>
            ))}
          </Card>
        )}

        {track.lessons.length > 0 && !cert ? (
          <Text variant="caption" tone="muted">Pass every quiz ({data.passPct}%+) to get the certificate.</Text>
        ) : null}
      </Screen>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader title={track?.title.split(":")[0] ?? "AINA Academy"} />
      {body}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start", gap: spacing.md, paddingVertical: spacing.md, paddingHorizontal: spacing.lg, minHeight: 56 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.line },
  cert: { flexDirection: "row", alignItems: "center", gap: spacing.md, borderWidth: 1, borderColor: palette.success, backgroundColor: palette.successBg, borderRadius: radius.md, padding: spacing.md },
});
