/**
 * InvestorCard — one client in the Clients list, in two lines so six or seven
 * fit a phone screen:
 *   ● Name ............................. AUM
 *     ••••••234F · RM Priya Shah    KYC Hold
 * The circle is the firm's client category (A / B / C / D); the small dot on
 * it is the health band. AUM shows only when the client holds something —
 * never a column of ₹0. The KYC pill appears only when KYC needs action.
 * Tap opens the 360° detail; long-press raises row actions. Call and WhatsApp
 * are a swipe away (features/lists/SwipeableClientRow).
 */

import React from "react";
import { View, StyleSheet } from "react-native";
import { Card } from "../ui/Card";
import { Text } from "../ui/Text";
import { palette, spacing, fontWeight } from "../../theme/tokens";
import { toneColors, type Tone } from "../../theme";
import { kycBadge } from "../../lib/status";
import { aumLabel, clientSubLine, kycNeedsAttention } from "../../features/lists/clientRow";
import type { Investor } from "../../features/investors/api";

export const HEALTH_DOT: Record<string, string> = { green: palette.success, amber: palette.warning, red: palette.danger };

/** The firm's A / B / C / D client category, each with its own soft tint. */
const CATEGORY_TONE: Record<string, Tone> = { A: "brand", B: "info", C: "violet", D: "neutral" };

export function categoryOf(v: unknown): string | null {
  const c = typeof v === "string" ? v.trim().toUpperCase() : "";
  return c ? c.slice(0, 2) : null;
}

export function InvestorCard({ investor, onPress, onLongPress, rmName }: {
  investor: Investor;
  onPress: () => void;
  onLongPress?: () => void;
  /** The client's RM, when the list knows the name. */
  rmName?: string | null;
}) {
  const dot = investor.healthBand ? HEALTH_DOT[investor.healthBand] : undefined;
  // Nothing held reads as nothing — a column of ₹0 down the list is noise.
  const aumNum = Number(investor.aum);
  const aum = Number.isFinite(aumNum) && aumNum > 0 ? aumLabel(investor.aum) : null;
  const kyc = kycNeedsAttention(investor.kycStatus) ? kycBadge(investor.kycStatus) : null;
  const cat = categoryOf(investor.clientCategory);
  const tone = toneColors(cat ? CATEGORY_TONE[cat] ?? "neutral" : "neutral");
  // No category: the client's initials, quiet grey — never a bare dash.
  const initials = String(investor.name ?? "").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";

  return (
    <Card onPress={onPress} onLongPress={onLongPress} padded={false} style={styles.card}>
      <View
        style={[styles.avatar, { backgroundColor: cat ? tone.bg : palette.surfaceSunken }]}
        accessibilityLabel={cat ? `Category ${cat}` : "No category"}
      >
        <Text style={[styles.avatarTxt, { color: cat ? tone.fg : palette.muted }, !cat && { fontSize: 13 }]} allowFontScaling={false}>{cat ?? initials}</Text>
        {dot ? <View style={[styles.health, { backgroundColor: dot }]} /> : null}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={styles.line}>
          <Text variant="body" numberOfLines={1} style={styles.name}>{investor.name}</Text>
          {aum ? <Text variant="body" style={styles.aum} numberOfLines={1}>{aum}</Text> : null}
        </View>
        <View style={[styles.line, styles.sub]}>
          <Text variant="caption" tone="muted" numberOfLines={1} style={{ flex: 1 }}>{clientSubLine(investor.pan, rmName)}</Text>
          {kyc ? (
            <View style={[styles.kyc, { backgroundColor: toneColors(kyc.tone).bg }]}>
              <Text variant="caption" style={{ color: toneColors(kyc.tone).fg, fontWeight: fontWeight.semibold, fontSize: 11 }} numberOfLines={1}>{kyc.label}</Text>
            </View>
          ) : null}
        </View>
      </View>
    </Card>
  );
}

const AV = 40;

const styles = StyleSheet.create({
  card: { marginBottom: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.md },
  avatar: { width: AV, height: AV, borderRadius: AV / 2, alignItems: "center", justifyContent: "center" },
  avatarTxt: { fontSize: 16, fontWeight: "700" },
  health: { position: "absolute", right: -1, bottom: -1, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: palette.surface },
  line: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  name: { flex: 1, fontWeight: fontWeight.semibold, color: palette.ink },
  aum: { fontWeight: fontWeight.semibold, color: palette.ink },
  sub: { marginTop: 3 },
  kyc: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
});
