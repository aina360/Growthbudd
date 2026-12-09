/**
 * A lesson's video — expo-video with the platform controls (full screen
 * included), a 1× · 1.25× · 1.5× speed switch, and the web player's watch
 * heartbeat: it resumes where you stopped, counts only seconds actually played
 * (a scrub forward is not "watched"), beats every 15 s and on leaving, and marks
 * the video done at its end.
 *
 * The file is AINA's own training media behind a short-lived signed link
 * (GET /api/academy/catalog/video/:key) — the link carries its own credential,
 * so the player sends no Bearer header to the storage host.
 *
 * expo-video is a native module: a build without it (an older binary) shows
 * "Update the app to watch" instead of crashing — the steps and quiz still work.
 */

import { SafeSection } from "../../components/ErrorBoundaries";
import React, { useEffect, useRef, useState } from "react";
import { View, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import { Text } from "../../components/ui/Text";
import { Button } from "../../components/ui/Button";
import { Segmented } from "../../components/ui/Segmented";
import { API_BASE_URL } from "../../config";
import { useSession } from "../../state/session";
import { palette, spacing, radius } from "../../theme/tokens";
import { recordWatch, useLessonVideoUrl, watchedDelta } from "./api";

type ExpoVideoModule = typeof import("expo-video");
let ExpoVideo: ExpoVideoModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  ExpoVideo = require("expo-video") as ExpoVideoModule;
} catch {
  ExpoVideo = null;
}

const BEAT_MS = 15_000;
const SPEEDS = [
  { key: "1", label: "1×" },
  { key: "1.25", label: "1.25×" },
  { key: "1.5", label: "1.5×" },
];

export function LessonVideo({
  lessonKey,
  title,
  video,
  startAt,
  onDone,
}: {
  lessonKey: string;
  title: string;
  video: { version: number; seconds: number } | null;
  startAt: number;
  /** Called once the video plays to its end (the heartbeat has been sent). */
  onDone?: () => void;
}) {
  const link = useLessonVideoUrl(lessonKey, !!video && !!ExpoVideo);

  if (!video) {
    return (
      <Placeholder icon="film" title="Video coming soon" message="The steps and quiz below cover everything in this lesson." />
    );
  }
  if (!ExpoVideo) {
    return <Placeholder icon="download" title="Update the app to watch" message="This version of the app cannot play lesson videos." />;
  }
  // A reply without a link is a failure too — never "Loading…" forever.
  if (link.isError || (link.isSuccess && typeof link.data?.url !== "string")) {
    return (
      <View style={[styles.box, styles.center]}>
        <Feather name="alert-circle" size={24} color={palette.faint} />
        <Text variant="body" tone="muted" center>Couldn't load the video.</Text>
        <Button label="Try again" size="sm" variant="secondary" onPress={() => link.refetch()} />
      </View>
    );
  }
  if (!link.data?.url) return <View style={[styles.box, styles.center]}><Text variant="caption" tone="muted">Loading video…</Text></View>;
  return (
    <SafeSection label="the video">
      <Player key={link.data.url} url={link.data.url} lessonKey={lessonKey} title={title} startAt={Number(startAt) || 0} onDone={onDone} />
    </SafeSection>
  );
}

function Player({ url, lessonKey, title, startAt, onDone }: { url: string; lessonKey: string; title: string; startAt: number; onDone?: () => void }) {
  const { useVideoPlayer, VideoView } = ExpoVideo!;
  // A local-storage server (development) serves the file from the CRM itself, behind the session.
  const token = useSession.getState().token;
  const sameOrigin = url.startsWith(API_BASE_URL);
  const player = useVideoPlayer(sameOrigin && token ? { uri: url, headers: { Authorization: `Bearer ${token}` } } : { uri: url }, (p) => {
    p.timeUpdateEventInterval = 1;
  });
  const [speed, setSpeed] = useState("1");
  const watched = useRef(0);
  const sent = useRef(0);
  const last = useRef(0);
  const position = useRef(0);
  const doneOnce = useRef(false);

  useEffect(() => {
    const beat = (done = false) => {
      const w = Math.round(watched.current);
      if (!done && w === sent.current) return;
      sent.current = w;
      void recordWatch(lessonKey, w, position.current, done);
    };
    const subs = [
      player.addListener("timeUpdate", ({ currentTime }) => {
        watched.current += watchedDelta(last.current, currentTime);
        last.current = currentTime;
        position.current = currentTime;
      }),
      player.addListener("sourceLoad", ({ duration }) => {
        // Resume where you left off, unless that was the very end.
        if (startAt > 5 && (!duration || startAt < duration - 5)) player.currentTime = startAt;
        last.current = startAt > 5 ? startAt : 0;
      }),
      player.addListener("playToEnd", () => {
        beat(true);
        if (!doneOnce.current) { doneOnce.current = true; onDone?.(); }
      }),
    ];
    const t = setInterval(() => beat(false), BEAT_MS);
    return () => {
      subs.forEach((s) => s.remove());
      clearInterval(t);
      beat(false);
    };
  }, [player, lessonKey, startAt, onDone]);

  useEffect(() => {
    player.playbackRate = Number(speed);
  }, [player, speed]);

  return (
    <View style={{ gap: spacing.sm }}>
      <VideoView
        player={player}
        style={styles.box}
        nativeControls
        contentFit="contain"
        fullscreenOptions={{ enable: true }}
        allowsPictureInPicture={false}
        accessibilityLabel={title}
      />
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: spacing.sm }}>
        <Text variant="caption" tone="muted">Speed</Text>
        <View style={{ width: 200 }}>
          <Segmented options={SPEEDS} value={speed} onChange={setSpeed} />
        </View>
      </View>
    </View>
  );
}

function Placeholder({ icon, title, message }: { icon: "film" | "download"; title: string; message: string }) {
  return (
    <View style={[styles.box, styles.center, { backgroundColor: palette.surfaceSunken }]}>
      <Feather name={icon} size={26} color={palette.faint} />
      <Text variant="subtitle" center>{title}</Text>
      <Text variant="secondary" center style={{ maxWidth: 280 }}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: "100%", aspectRatio: 16 / 9, borderRadius: radius.lg, overflow: "hidden", backgroundColor: palette.black },
  center: { alignItems: "center", justifyContent: "center", gap: spacing.sm, padding: spacing.lg, backgroundColor: palette.surfaceSunken },
});
