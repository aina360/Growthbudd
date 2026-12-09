/**
 * Where a lead is on the board, at a glance: six dots joined by a line —
 * New → Contacted → Meeting → Met → Proposal → Won. Steps passed are filled in
 * the firm's colour, the current one is ringed, a won lead goes green, and a
 * lost lead turns the strip red with "Lost" in place of the next step. The
 * columns are LEAD_STAGES, so a stage added there appears here too.
 */
import React from "react";
import { View, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import { Text } from "../../components/ui/Text";
import { palette, fontWeight } from "../../theme/tokens";
import { toneColors } from "../../theme";
import { useBrand } from "../../theme/brand";
import { LEAD_STAGES, canonicalStage } from "./api";

const SHORT: Record<string, string> = {
  new: "New", call_done: "Contacted", meeting_scheduled: "Meeting", meeting_done: "Met", proposal_sent: "Proposal", won_lead: "Won",
};

export function LeadJourneyStrip({ stage, converted }: { stage?: string | null; converted?: boolean }) {
  const { brand } = useBrand();
  const steps = LEAD_STAGES.filter((s) => s.key !== "not_qualified");
  const key = converted ? "won_lead" : canonicalStage(stage);
  const lost = key === "not_qualified";
  const at = lost ? -1 : steps.findIndex((s) => s.key === key);
  const won = key === "won_lead";
  const on = won ? palette.success : brand;
  const danger = toneColors("danger").fg;

  return (
    <View style={styles.wrap} accessibilityLabel={lost ? "Lead lost" : `Lead stage ${at + 1} of ${steps.length}: ${SHORT[key] ?? key}`}>
      {steps.map((s, i) => {
        const done = !lost && i < at;
        const cur = !lost && i === at;
        const color = lost ? palette.line : done || cur ? on : palette.line;
        return (
          <View key={s.key} style={styles.step}>
            <View style={styles.track}>
              <View style={[styles.line, { backgroundColor: i === 0 ? "transparent" : (done || cur) ? on : lost ? danger + "44" : palette.line }]} />
              <View style={[styles.dot, { backgroundColor: done || (cur && won) ? on : palette.surface, borderColor: lost ? danger + "66" : color }, cur && !won && { borderWidth: 3, width: 16, height: 16 }]}>
                {done || (cur && won) ? <Feather name="check" size={9} color={palette.white} /> : null}
              </View>
              <View style={[styles.line, { backgroundColor: i === steps.length - 1 ? "transparent" : done ? on : lost ? danger + "44" : palette.line }]} />
            </View>
            <Text numberOfLines={1} style={[styles.lbl, { color: cur ? on : done ? palette.ink70 : palette.faint }, cur && { fontWeight: fontWeight.bold }]}>{SHORT[s.key] ?? s.label}</Text>
          </View>
        );
      })}
      {lost ? (
        <View style={[styles.lost, { backgroundColor: toneColors("danger").bg }]}>
          <Feather name="x" size={11} color={danger} />
          <Text style={{ color: danger, fontSize: 11, fontWeight: fontWeight.bold }}>Lost</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: "row", alignItems: "flex-start", marginTop: 14 },
  step: { flex: 1, alignItems: "center", minWidth: 0 },
  track: { flexDirection: "row", alignItems: "center", alignSelf: "stretch", height: 16 },
  line: { flex: 1, height: 3, borderRadius: 2 },
  dot: { width: 14, height: 14, borderRadius: 8, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  lbl: { fontSize: 11, marginTop: 4 },
  lost: { flexDirection: "row", alignItems: "center", gap: 2, borderRadius: 999, paddingHorizontal: 7, height: 18, marginLeft: 4 },
});
