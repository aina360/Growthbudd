/**
 * AINA Academy — continue where you stopped, the tracks for your role, every
 * other track, and your certificates (download / share the PDF). The web
 * Academy page's order.
 */

import { SectionHeading } from "../../components/ui/SectionHeading";
import React, { useState } from "react";
import { View, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { Screen } from "../../components/ui/Screen";
import { Card } from "../../components/ui/Card";
import { Text } from "../../components/ui/Text";
import { Button } from "../../components/ui/Button";
import { StatusPill } from "../../components/ui/StatusPill";
import { Skeleton } from "../../components/ui/Skeleton";
import { ErrorState } from "../../components/states";
import { toast } from "../../lib/toast";
import { errorMessage } from "../../lib/errors";
import { palette, spacing, radius, fontWeight } from "../../theme/tokens";
import { useAcademy, downloadCertificate, trackMinutes, type TrackDto } from "./api";
import { ProgressRing, TrackIcon } from "./parts";

export function AcademyHome() {
  const router = useRouter();
  const { data, isLoading, isError, error, refetch, isRefetching } = useAcademy();
  const [downloading, setDownloading] = useState<string | null>(null);

  const download = async (trackKey: string) => {
    if (downloading) return;
    setDownloading(trackKey);
    try {
      await downloadCertificate(trackKey);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setDownloading(null);
    }
  };

  let body: React.ReactNode;
  if (isError && !data) body = <ErrorState message={(error as Error)?.message} onRetry={refetch} />;
  else if (isLoading || !data) body = <View style={{ padding: spacing.lg, gap: spacing.sm }}><Skeleton width="100%" height={84} /><Skeleton width="100%" height={84} /><Skeleton width="100%" height={84} /></View>;
  else {
    const forYou = data.tracks.filter((t) => t.forYou);
    const others = data.tracks.filter((t) => !t.forYou);
    const resumeTrack = data.resume ? data.tracks.find((t) => t.key === data.resume!.trackKey) : null;
    const resumeLesson = resumeTrack?.lessons.find((l) => l.slug === data.resume!.lessonSlug);
    const earned = data.tracks.filter((t) => data.certificates.some((c) => c.trackKey === t.key));
    body = (
      <Screen scroll padded onRefresh={refetch} refreshing={isRefetching} contentStyle={{ paddingTop: spacing.lg, paddingBottom: spacing["3xl"], gap: spacing.xl }}>
        {resumeTrack && resumeLesson ? (
          <Card onPress={() => router.push(`/m/academy/${resumeTrack.key}/${resumeLesson.slug}` as any)}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
              <View style={styles.play}><Feather name="play" size={20} color={palette.white} /></View>
              <View style={{ flex: 1 }}>
                <Text variant="caption" tone="muted" numberOfLines={1}>{data.resume!.started ? "Continue" : "Start with"} · {resumeTrack.title}</Text>
                <Text variant="subtitle" numberOfLines={2}>{resumeLesson.title}</Text>
              </View>
              <Feather name="chevron-right" size={18} color={palette.faint} />
            </View>
          </Card>
        ) : null}

        <TrackList title="For you" tracks={forYou} onOpen={(t) => router.push(`/m/academy/${t.key}` as any)} />
        {others.length > 0 ? <TrackList title="All tracks" tracks={others} onOpen={(t) => router.push(`/m/academy/${t.key}` as any)} /> : null}

        {earned.length > 0 ? (
          <View>
            <SectionHeading text="My certificates" icon="award" />
            <Card flat style={{ padding: 0, overflow: "hidden" }}>
              {earned.map((t, i) => {
                const c = data.certificates.find((x) => x.trackKey === t.key)!;
                return (
                  <View key={t.key} style={[styles.certRow, i < earned.length - 1 && styles.divider]}>
                    <Feather name="award" size={22} color={palette.warning} />
                    <View style={{ flex: 1 }}>
                      <Text variant="body" numberOfLines={2} style={{ color: palette.ink, fontWeight: fontWeight.medium }}>{t.title}</Text>
                      <Text variant="caption" tone="muted">Score {c.scorePct}% · No. {c.code}</Text>
                    </View>
                    <Button label="Download" size="sm" variant="secondary" loading={downloading === t.key} onPress={() => download(t.key)} />
                  </View>
                );
              })}
            </Card>
          </View>
        ) : null}
      </Screen>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader title="AINA Academy" />
      {body}
    </View>
  );
}

function TrackList({ title, tracks, onOpen }: { title: string; tracks: TrackDto[]; onOpen: (t: TrackDto) => void }) {
  if (tracks.length === 0) return null;
  return (
    <View>
      <Text variant="caption" tone="faint" style={styles.groupTitle}>{title.toUpperCase()}</Text>
      <View style={{ gap: spacing.sm }}>
        {tracks.map((t) => {
          const s = t.stats;
          const minutes = trackMinutes(t);
          const count = t.lessons.length || t.upcoming.length;
          return (
            <Card key={t.key} onPress={() => onOpen(t)}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: spacing.md }}>
                <TrackIcon icon={t.icon} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="subtitle">{t.title}</Text>
                  <Text variant="caption" tone="muted">{t.audience}</Text>
                  <View style={styles.meta}>
                    <Text variant="caption" tone="muted">{count} lessons{minutes > 0 ? ` · ${minutes} min` : ""}</Text>
                    {t.lessons.length === 0 ? (
                      <StatusPill size="sm" dot={false} label="Coming soon" tone="neutral" />
                    ) : s.done ? (
                      <StatusPill size="sm" dot={false} label="Completed" tone="success" />
                    ) : s.started ? (
                      <StatusPill size="sm" dot={false} label="In progress" tone="info" />
                    ) : null}
                  </View>
                </View>
                {t.lessons.length > 0 ? <ProgressRing done={s.passed} total={s.total} /> : null}
              </View>
            </Card>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  groupTitle: { letterSpacing: 0.6, marginBottom: spacing.sm },
  play: { width: 44, height: 44, borderRadius: radius.md, backgroundColor: palette.brand, alignItems: "center", justifyContent: "center" },
  meta: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.xs },
  certRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md, paddingHorizontal: spacing.lg },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.line },
});
