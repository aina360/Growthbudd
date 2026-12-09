/**
 * My pay — Payslips · Claims · Tax, the web's three My pay tabs on one screen.
 * /m/my-pay, /m/my-pay/claims and /m/my-pay/tax open it on their tab (so the
 * CRM's /dashboard/my-pay/… links land on the right one).
 */

import React, { useState } from "react";
import { View } from "react-native";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { Segmented } from "../../components/ui/Segmented";
import { palette, spacing } from "../../theme/tokens";
import { PayslipsTab } from "./PayslipsTab";
import { ClaimsTab } from "./ClaimsTab";
import { TaxTab } from "./TaxTab";

export type MyPayTab = "payslips" | "claims" | "tax";

const TABS: { key: MyPayTab; label: string }[] = [
  { key: "payslips", label: "Payslips" },
  { key: "claims", label: "Claims" },
  { key: "tax", label: "Tax" },
];

export function MyPayScreen({ tab: initial = "payslips" }: { tab?: MyPayTab }) {
  const [tab, setTab] = useState<MyPayTab>(initial);
  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader title="My pay" />
      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.md }}>
        <Segmented options={TABS} value={tab} onChange={setTab} />
      </View>
      <View style={{ flex: 1 }}>
        {tab === "payslips" ? <PayslipsTab /> : tab === "claims" ? <ClaimsTab /> : <TaxTab />}
      </View>
    </View>
  );
}
