/**
 * Claim an expense — POST /api/me/pay/claims, the web form's fields and rules:
 * a category, the bill date (not in the future), the amount, an optional bill
 * number and what it was for (3+ characters). It goes to the reporting manager;
 * the server refuses a bill already claimed. The API takes no receipt file —
 * the bill is kept and shown to the manager on request.
 */

import React, { useState } from "react";
import { View, ScrollView, KeyboardAvoidingView } from "react-native";
import { useRouter } from "expo-router";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { Text } from "../../components/ui/Text";
import { TextField } from "../../components/ui/TextField";
import { SelectField } from "../../components/ui/SelectField";
import { Button } from "../../components/ui/Button";
import { DateField } from "../../components/form/DateField";
import { StickyActionBar } from "../../components/form/StickyActionBar";
import { toast } from "../../lib/toast";
import { errorMessage } from "../../lib/errors";
import { palette, spacing } from "../../theme/tokens";
import { useCreateClaim } from "./api";
import { amountOf, indiaToday } from "./format";
import { CLAIM_CATEGORIES } from "./labels";

export function NewClaimScreen() {
  const router = useRouter();
  const create = useCreateClaim();
  const [category, setCategory] = useState("");
  const [claimDate, setClaimDate] = useState("");
  const [amount, setAmount] = useState("");
  const [billNumber, setBillNumber] = useState("");
  const [description, setDescription] = useState("");
  const [tried, setTried] = useState(false);

  const value = amountOf(amount) ?? 0;
  const today = indiaToday();
  const errors = {
    category: !category ? "Choose what it was for" : undefined,
    claimDate: !claimDate ? "Pick the date on the bill" : claimDate > today ? "The bill date cannot be in the future." : undefined,
    amount: value <= 0 ? "Enter the amount" : value > 1_000_000 ? "Up to ₹10,00,000" : undefined,
    description: description.trim().length < 3 ? "Say what it was for" : undefined,
  };
  const ok = !Object.values(errors).some(Boolean);

  const save = () => {
    setTried(true);
    if (!ok || create.isPending) return;
    create.mutate(
      { category, claimDate, amount: value, billNumber: billNumber.trim() || undefined, description: description.trim() },
      {
        onSuccess: () => {
          toast.success("Claim sent to your manager.");
          router.back();
        },
        onError: (e) => toast.error(errorMessage(e)),
      }
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: palette.surfaceAlt }}>
      <ScreenHeader title="Claim an expense" />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xl }} keyboardShouldPersistTaps="handled">
          <SelectField
            label="What for"
            required
            value={category || null}
            options={CLAIM_CATEGORIES.map((c) => ({ value: c.key, label: c.label }))}
            onChange={setCategory}
            placeholder="Choose…"
            error={tried ? errors.category : undefined}
          />
          <DateField label="Date on the bill" required value={claimDate} onChange={setClaimDate} max={today} error={tried ? errors.claimDate : undefined} />
          <TextField label="Amount (₹)" required value={amount} onChangeText={setAmount} keyboardType="decimal-pad" error={tried ? errors.amount : undefined} />
          <TextField label="Bill or invoice number" value={billNumber} onChangeText={setBillNumber} autoCapitalize="characters" maxLength={60} />
          <Text variant="caption" tone="muted" style={{ marginTop: -spacing.sm, marginBottom: spacing.md }}>Keep the bill — your manager may ask for it.</Text>
          <TextField
            label="Details"
            required
            value={description}
            onChangeText={setDescription}
            placeholder="e.g. Client visit to Vadodara — Mehta family review"
            maxLength={300}
            multiline
            error={tried ? errors.description : undefined}
          />
        </ScrollView>
        <StickyActionBar>
          <Button label="Send for approval" full loading={create.isPending} onPress={save} />
        </StickyActionBar>
      </KeyboardAvoidingView>
    </View>
  );
}
