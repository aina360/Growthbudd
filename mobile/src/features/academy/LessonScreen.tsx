/**
 * One Academy lesson, as the web shows it: the video, the steps, and the quiz;
 * the guide (key terms, what it is, why it matters, an example, "what do you do
 * when…", common mistakes) folds under More details.
 */

import React, { useCallback, useState } from "react";
import { View, Pressable, StyleSheet } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { Feather } from "@expo/vector-icons";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { Screen } from "../../components/ui/Screen";
import { Card } from "../../components/ui/Card";
import { Text } from "../../components/ui/Text";
import { Button } from "../../components/ui/Button";
import { Skeleton } from "../../components/ui/Skeleton";
import { EmptyState, ErrorState } from "../../components/states";
import { toMobileRoute } from "../command-center/api";
import { palette, spacing, radius, fontWeight } from "../../theme/tokens";
import { ACADEMY_KEY, findLesson, useAcademy, type LessonDto } from "./api";
import { LessonVideo } from "./LessonVideo";
import { LessonQuiz } from "./LessonQuiz";
import { Rich } from "./parts";

export function LessonScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const { trackKey, lessonSlug } = useLocalSearchParams<{ trackKey: string; lessonSlug: string }>();
  const { data, isLoading, isError, error, refetch } = useAcademy();
  const found = findLesson(data, trackKey, lessonSlug);
  // The video's end marks the lesson started on the track page.
  const onVideoDone = useCallback(() => { void qc.invalidateQueries({ queryKey: [...ACADEMY_KEY, "catalog"] }); }, [qc]);

  let body: React.ReactNode;
  if (isError && !data) body = <ErrorState message={(error as Error)?.message} onRetry={refetch} />;
  else if (isLoading || !data) body = <View style={{ padding: spacing.lg, gap: spacing.sm }}><Skeleton width="100%" height={190} /><Skeleton width="100%" height={120} /></View>;
  else if (!found) body = <EmptyState icon="book-open" title="Lesson not found" />;
  else {
    const { track, lesson, prev, next } = found;
    const p = data.progress[lesson.key];
    const open = (slug: string) => router.replace(`/m/academy/${track.key}/${slug}` as any);
    const openIn = lesson.openIn ? toMobileRoute(lesson.openIn.href) : null;
    body = (
      <Screen scroll padded contentStyle={{ paddingTop: spacing.lg, paddingBottom: spacing["3xl"], gap: spacing.lg }}>
        {/* Keyed so moving to the next lesson starts a fresh player and heartbeat. */}
        <LessonVideo key={lesson.key} lessonKey={lesson.key} title={lesson.title} video={lesson.video} startAt={p?.videoPosition ?? 0} onDone={onVideoDone} />

        <Card flat>
          <View style={styles.h}><Feather name="list" size={16} color={palette.brandDark} /><Text variant="heading">Steps</Text></View>
          {lesson.steps.map((st, i) => (
            <View key={i} style={styles.step}>
              <View style={styles.stepNo}><Text variant="caption" dense style={{ color: palette.brandDark, fontWeight: fontWeight.semibold }}>{i + 1}</Text></View>
              <Rich text={st} variant="body" style={{ flex: 1 }} />
            </View>
          ))}
          {lesson.openIn && openIn ? (
            <View style={{ marginTop: spacing.sm, alignItems: "flex-start" }}>
              <Button label={lesson.openIn.label} size="sm" variant="secondary" icon={<Feather name="external-link" size={14} color={palette.ink} />} onPress={() => router.push(openIn as any)} />
            </View>
          ) : null}
        </Card>

        <MoreDetails key={`more-${lesson.key}`} lesson={lesson} />

        <LessonQuiz
          key={`quiz-${lesson.key}`}
          lessonKey={lesson.key}
          questions={lesson.quiz}
          initial={{ bestPct: p?.quizBestPct ?? null, passed: !!p?.passed, attempts: p?.quizAttempts ?? 0 }}
          next={next ? { label: "Next lesson", onPress: () => open(next.slug) } : { label: "Back to the track", onPress: () => (router.canGoBack() ? router.back() : router.replace(`/m/academy/${track.key}` as any)) }}
        />

        <View style={styles.nav}>
          {prev ? (
            <Pressable onPress={() => open(prev.slug)} style={styles.navBtn} accessibilityRole="button" accessibilityLabel={`Previous: ${prev.title}`}>
              <Feather name="chevron-left" size={16} color={palette.brandDark} />
              <Text variant="label" tone="brand" numberOfLines={1} style={{ flexShrink: 1 }}>{prev.title}</Text>
            </Pressable>
          ) : <View />}
          {next ? (
            <Pressable onPress={() => open(next.slug)} style={[styles.navBtn, { justifyContent: "flex-end" }]} accessibilityRole="button" accessibilityLabel={`Next: ${next.title}`}>
              <Text variant="label" tone="brand" numberOfLines={1} style={{ flexShrink: 1 }}>{next.title}</Text>
              <Feather name="chevron-right" size={16} color={palette.brandDark} />
            </Pressable>
          ) : null}
        </View>
      </Screen>
    );
  }

  const subtitle = found ? `Lesson ${found.index + 1} of ${found.track.lessons.length} · ${found.lesson.minutes} min` : undefined;
  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader title={found?.lesson.title ?? "Lesson"} subtitle={subtitle} />
      {body}
    </View>
  );
}

/** The written guide, folded by default (the web's "More details"). */
function MoreDetails({ lesson }: { lesson: LessonDto }) {
  const [open, setOpen] = useState(false);
  return (
    <Card flat style={{ padding: 0, overflow: "hidden" }}>
      <Pressable onPress={() => setOpen((o) => !o)} style={styles.fold} accessibilityRole="button" accessibilityState={{ expanded: open }}>
        <Feather name={open ? "chevron-up" : "chevron-down"} size={18} color={palette.muted} />
        <Text variant="subtitle">More details</Text>
      </Pressable>
      {open ? (
        <View style={styles.foldBody}>
          {lesson.terms.length > 0 ? (
            <Guide icon="book-open" title="Key terms">
              {lesson.terms.map((w) => (
                <View key={w.term} style={styles.soft}>
                  <Text variant="body" style={{ color: palette.ink, fontWeight: fontWeight.semibold }}>{w.term}</Text>
                  <Text variant="secondary">{w.meaning}</Text>
                </View>
              ))}
            </Guide>
          ) : null}

          <Guide icon="book-open" title="What it is">
            <Rich text={lesson.what} variant="body" />
          </Guide>

          <Guide icon="target" title="Why it matters">
            {lesson.why.map((w, i) => (
              <View key={i} style={{ flexDirection: "row", gap: spacing.sm }}>
                <View style={styles.bullet} />
                <Rich text={w} variant="body" style={{ flex: 1 }} />
              </View>
            ))}
          </Guide>

          <Guide icon="zap" title={`Example: ${lesson.example.title}`}>
            <View style={[styles.soft, { gap: spacing.sm }]}>
              {lesson.example.body.map((para, i) => <Rich key={i} text={para} variant="body" />)}
            </View>
          </Guide>

          {lesson.scenarios.length > 0 ? (
            <Guide icon="help-circle" title="What do you do when…">
              {lesson.scenarios.map((s, i) => (
                <View key={i} style={styles.scenario}>
                  <Text variant="body" style={{ color: palette.ink, fontWeight: fontWeight.medium }}>{s.situation}</Text>
                  <Rich text={s.action} variant="secondary" style={{ marginTop: 4 }} />
                </View>
              ))}
            </Guide>
          ) : null}

          {lesson.mistakes.length > 0 ? (
            <Guide icon="alert-triangle" title="Common mistakes">
              {lesson.mistakes.map((m, i) => (
                <View key={i} style={[styles.soft, { backgroundColor: palette.warningBg }]}>
                  <Text variant="body" style={{ color: palette.ink, fontWeight: fontWeight.medium }}>{m.mistake}</Text>
                  <Text variant="secondary">{m.cost}</Text>
                </View>
              ))}
            </Guide>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

function Guide({ icon, title, children }: { icon: "book-open" | "target" | "zap" | "help-circle" | "alert-triangle"; title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: spacing.sm }}>
      <View style={styles.h}><Feather name={icon} size={16} color={icon === "alert-triangle" || icon === "zap" ? palette.warning : palette.brandDark} /><Text variant="subtitle" style={{ flex: 1 }}>{title}</Text></View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  h: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.sm },
  step: { flexDirection: "row", alignItems: "flex-start", gap: spacing.md, marginBottom: spacing.sm },
  stepNo: { width: 24, height: 24, borderRadius: 12, backgroundColor: palette.brandLight, alignItems: "center", justifyContent: "center", marginTop: 1 },
  fold: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 52, paddingHorizontal: spacing.lg },
  foldBody: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line, padding: spacing.lg, gap: spacing.xl },
  soft: { backgroundColor: palette.surfaceSunken, borderRadius: radius.md, padding: spacing.md, gap: 2 },
  scenario: { borderWidth: 1, borderColor: palette.line, borderRadius: radius.md, padding: spacing.md },
  bullet: { width: 6, height: 6, borderRadius: 3, backgroundColor: palette.brand, marginTop: 9 },
  nav: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md },
  navBtn: { flex: 1, flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44 },
});
