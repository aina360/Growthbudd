/**
 * Overview — what is open with this client: their open tasks (both links a
 * task has to a client) with a one-tap complete, and meetings in the next 30
 * days. Completing a task that needs approval sends it for approval instead
 * (the server decides; the toast says which). A tap on a row opens it.
 */

import { celebrate } from "../../../components/Celebration";
import React, { useState } from "react";
import { View, Pressable, ActivityIndicator, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { Text } from "../../../components/ui/Text";
import { palette, spacing, fontWeight } from "../../../theme/tokens";
import { fmtDate, fmtDateTime } from "../../../lib/format";
import { toast } from "../../../lib/toast";
import { api } from "../../../api/client";
import { queuedPatch } from "../../../lib/offlineQueue";
import { useMe } from "../../../api/me";
import { statusMessage, statusUndo } from "../../lists/taskUndo";
import { Section, Empty } from "./primitives";
import { canCompleteTask, isOverdue, openClientTasks, upcomingMeetings } from "../client-work";
import { safeTitle, textOf } from "../safe";

const SHOW = 6;

export function ClientWork({ d, id }: { d: any; id: string }) {
  const router = useRouter();
  const qc = useQueryClient();
  const me = useMe().data;
  const [busy, setBusy] = useState<string | null>(null);
  const [allTasks, setAllTasks] = useState(false);
  const tasks = openClientTasks<any>(d.tasks);
  const meetings = upcomingMeetings<any>(d.reviewMeetings);
  const shownTasks = allTasks ? tasks : tasks.slice(0, SHOW);

  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: ["investor-full", id] }),
    qc.invalidateQueries({ queryKey: ["tasks"] }),
    qc.invalidateQueries({ queryKey: ["task-kpis"] }),
  ]);

  const complete = async (t: any) => {
    if (busy) return;
    setBusy(t.id);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      const r = await queuedPatch<any>(`/api/tasks/${t.id}`, { status: "completed" }, "Task update");
      if (!r) return; // kept on the phone until there is signal — the queue said so
      if (r?.status === "completed") celebrate();
      const plan = statusUndo(t.status, "completed", r);
      const msg = statusMessage("completed", r, "Completed");
      if (plan) {
        toast.undo(msg, async () => {
          try {
            await queuedPatch(`/api/tasks/${t.id}`, plan.body, "Task update");
            // A recurring task's next occurrence goes to Trash with the undo (recoverable).
            if (plan.trashId) await api.del(`/api/tasks/${plan.trashId}`).catch(() => {});
          } catch (e: any) {
            toast.error(e?.message ?? "Couldn't undo");
          } finally {
            await refresh();
          }
        });
      } else toast.success(msg);
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't complete the task");
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  return (
    <>
      <Section title="Open tasks" icon="check-square" right={tasks.length ? <Text variant="caption" tone="faint">{tasks.length}</Text> : undefined}>
        {tasks.length === 0 ? <Empty text="None." /> : shownTasks.map((t) => {
          const late = isOverdue(t);
          const pending = t.approvalStatus === "pending";
          const can = !pending && canCompleteTask(t, me?.user?.id, me?.capabilities);
          return (
            <View key={t.id} style={styles.row}>
              <Pressable style={{ flex: 1 }} onPress={() => router.push(`/m/tasks/${t.id}` as any)} accessibilityRole="button" accessibilityLabel={`Open task ${textOf(t.title)}`}>
                <Text style={{ fontWeight: fontWeight.medium, color: palette.ink }} numberOfLines={2}>{textOf(t.title) || "Task"}</Text>
                <Text variant="secondary" style={late ? { color: palette.danger } : undefined} numberOfLines={1}>
                  {pending ? "Awaiting approval" : t.dueAt ? `${late ? "Overdue · " : ""}${fmtDate(t.dueAt)}` : "No due date"}
                </Text>
              </Pressable>
              {can ? (
                <Pressable
                  onPress={() => complete(t)}
                  disabled={!!busy}
                  hitSlop={6}
                  style={styles.done}
                  accessibilityRole="button"
                  accessibilityLabel={`Complete ${textOf(t.title) || "task"}`}
                >
                  {busy === t.id ? <ActivityIndicator size="small" color={palette.brand} /> : <Feather name="check-circle" size={22} color={busy ? palette.faint : palette.success} />}
                </Pressable>
              ) : null}
            </View>
          );
        })}
        {tasks.length > SHOW ? (
          <Text variant="caption" tone="brand" style={{ marginTop: spacing.sm }} onPress={() => setAllTasks((x) => !x)}>
            {allTasks ? "Show fewer" : `Show all ${tasks.length}`}
          </Text>
        ) : null}
      </Section>

      <Section title="Upcoming meetings" icon="calendar" right={meetings.length ? <Text variant="caption" tone="faint">{meetings.length}</Text> : undefined}>
        {meetings.length === 0 ? <Empty text="None in the next 30 days." /> : meetings.map((m) => (
          <Pressable key={m.id} style={styles.row} onPress={() => router.push(`/m/review-meetings/${m.id}` as any)} accessibilityRole="button">
            <Feather name="calendar" size={16} color={palette.brand} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: fontWeight.medium, color: palette.ink }} numberOfLines={1}>{textOf(m.subject) || safeTitle(m.meetingType) || "Meeting"}</Text>
              <Text variant="secondary" numberOfLines={1}>{[fmtDateTime(m.meetingDate), safeTitle(m.meetingMode) || null].filter(Boolean).join(" · ")}</Text>
            </View>
            <Feather name="chevron-right" size={16} color={palette.faint} />
          </Pressable>
        ))}
      </Section>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 48, paddingVertical: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.lineSoft },
  done: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
});
