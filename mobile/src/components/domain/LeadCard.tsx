/**
 * LeadCard — one lead. Two densities:
 *  - list: two lines, like a client row, so six or seven fit a phone screen:
 *      Name ................... [Meeting Scheduled]  ₹5L
 *      98765 43210 · Website · RM Priya          Tomorrow
 *    The amount is the intended amount — "—" when none, never ₹0. The
 *    follow-up turns red only once its India day has passed. Call, WhatsApp
 *    and Follow up are a swipe away (features/leads/SwipeableLeadRow).
 *  - compact: a card in a board column.
 * Tap opens the lead; long-press raises the row actions.
 */

import React from "react";
import { View, StyleSheet } from "react-native";
import { Card } from "../ui/Card";
import { Text } from "../ui/Text";
import { StatusPill } from "../ui/StatusPill";
import { toneColors } from "../../theme";
import { palette, radius, spacing, fontWeight } from "../../theme/tokens";
import { stageMeta, leadSourceLabel, type Lead } from "../../features/leads/api";
import { leadAmountLabel, leadFollowUp, leadStagePill, leadSubLine } from "../../features/leads/leadRow";

const BAND_TONE: Record<string, string> = { hot: palette.danger, warm: palette.warning, cold: palette.muted };

function BandChip({ band }: { band?: string | null }) {
  if (!band || typeof band !== "string") return null;
  const c = BAND_TONE[band] ?? palette.muted;
  return (
    <View style={[styles.band, { backgroundColor: c + "1A" }]}>
      <Text variant="caption" dense style={{ color: c, fontWeight: fontWeight.bold }}>{band.toUpperCase()}</Text>
    </View>
  );
}

export function LeadCard({ lead, onPress, onLongPress, compact }: { lead: Lead; onPress: () => void; onLongPress?: () => void; compact?: boolean }) {
  const amount = leadAmountLabel(lead);
  const fu = leadFollowUp(lead);

  if (compact) {
    return (
      <Card onPress={onPress} onLongPress={onLongPress} style={styles.compact} padded={false}>
        <View style={styles.line}>
          <Text variant="label" numberOfLines={1} style={{ flex: 1 }}>{lead.name ?? "Lead"}</Text>
          <BandChip band={lead.scoreBand} />
        </View>
        <Text variant="caption" tone="muted" numberOfLines={1}>
          {[amount !== "—" ? amount : null, lead.source ? leadSourceLabel(lead.source) : null].filter(Boolean).join(" · ") || " "}
        </Text>
        {fu?.overdue ? <StatusPill label="Overdue" tone="danger" size="sm" dot={false} /> : null}
      </Card>
    );
  }

  const meta = stageMeta(lead.stage);
  const sub = leadSubLine(lead);
  // The circle wears the stage's colour, like a client's wears its category.
  const av = toneColors(meta?.tone ?? "neutral");
  const initials = String(lead.name ?? "").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";
  return (
    <Card onPress={onPress} onLongPress={onLongPress} padded={false} style={styles.card}>
      <View style={[styles.avatar, { backgroundColor: av.bg }]}>
        <Text style={{ color: av.fg, fontSize: 13, fontWeight: fontWeight.bold }} allowFontScaling={false}>{initials}</Text>
        {fu?.overdue ? <View style={styles.overdueDot} /> : null}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
      <View style={styles.line}>
        <Text variant="subtitle" numberOfLines={1} style={{ flex: 1 }}>{lead.name ?? "Lead"}</Text>
        <StatusPill label={leadStagePill(lead.stage)} tone={meta?.tone ?? "neutral"} size="sm" dot={false} />
        {amount !== "—" ? <Text variant="subtitle" numberOfLines={1}>{amount}</Text> : null}
      </View>
      <View style={[styles.line, styles.sub]}>
        <Text variant="secondary" numberOfLines={1} style={{ flex: 1 }}>{sub || " "}</Text>
        {fu ? (
          <Text variant="secondary" numberOfLines={1} style={fu.overdue ? { color: palette.danger, fontWeight: fontWeight.semibold } : undefined}>{fu.label}</Text>
        ) : null}
      </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.md - 2, flexDirection: "row", alignItems: "center", gap: spacing.md },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  overdueDot: { position: "absolute", right: 0, bottom: 0, width: 11, height: 11, borderRadius: 6, backgroundColor: palette.danger, borderWidth: 2, borderColor: palette.surface },
  line: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  sub: { marginTop: 2 },
  band: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: radius.pill },
  compact: { marginBottom: spacing.sm, padding: spacing.md, gap: 4, width: 210 },
});
