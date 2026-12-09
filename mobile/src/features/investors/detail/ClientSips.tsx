/**
 * The client's SIPs, filtered by status — the web's ClientSipList (commit
 * 5ecd7e60): one chip per status the SIPs hold, with its count, plus All;
 * opens on Active, or on All when none is live. Rules in ../../sips/status-filter.
 */

import React, { useState } from "react";
import { View, ScrollView, StyleSheet } from "react-native";
import { Text } from "../../../components/ui/Text";
import { Chip } from "../../../components/ui/Chip";
import { palette, spacing, fontWeight } from "../../../theme/tokens";
import { safeTitle, moneyOrDash, textOf } from "../safe";
import { Section, Badge, Empty } from "./primitives";
import { defaultSipFilter, filterSips, sipStatusCounts, sipStatusLabel } from "../../sips/status-filter";

export function ClientSips({ sips: input }: { sips: any[] }) {
  const sips = (Array.isArray(input) ? input : []).filter((s) => s != null && typeof s === "object");
  const [filter, setFilter] = useState(() => defaultSipFilter(sips));
  const counts = sipStatusCounts(sips);
  const shown = filterSips(sips, filter);
  const active = sips.filter((s) => s.status === "active").length;

  return (
    <Section title="SIPs" icon="repeat" right={sips.length ? <Text variant="caption" tone="faint">{active} active</Text> : undefined}>
      {sips.length === 0 ? <Empty text="No SIPs." /> : (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} accessibilityLabel="Filter SIPs by status">
            {counts.map((c) => (
              <Chip key={c.status} label={sipStatusLabel(c.status)} count={c.count} selected={filter === c.status} onPress={() => setFilter(c.status)} />
            ))}
            <Chip label="All" count={sips.length} selected={filter === "all"} onPress={() => setFilter("all")} />
          </ScrollView>
          {shown.length === 0 ? (
            <Empty text={`No ${filter === "all" ? "" : `${sipStatusLabel(filter).toLowerCase()} `}SIPs.`} />
          ) : shown.map((s, i) => (
            <View key={s.id ?? i} style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text variant="caption" style={{ fontWeight: fontWeight.medium }} numberOfLines={1}>{textOf(s.schemeName) || textOf(s.schemeCode) || "SIP"}</Text>
                <Text variant="caption" tone="faint" numberOfLines={1}>
                  {[safeTitle(s.frequency) || null, textOf(s.sipDate) ? `day ${textOf(s.sipDate)}` : null].filter(Boolean).join(" · ") || "—"}
                </Text>
              </View>
              <View style={{ alignItems: "flex-end", gap: 2 }}>
                <Text variant="caption" style={{ fontWeight: fontWeight.semibold }}>{moneyOrDash(s.amount)}</Text>
                <Badge label={sipStatusLabel(s.status)} tone={s.status === "active" ? palette.success : palette.muted} />
              </View>
            </View>
          ))}
        </>
      )}
    </Section>
  );
}

const styles = StyleSheet.create({
  chips: { gap: spacing.sm, paddingBottom: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.lineSoft },
});
