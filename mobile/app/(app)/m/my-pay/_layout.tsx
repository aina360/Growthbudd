import React from "react";
import { Stack } from "expo-router";
import { palette } from "../../../../src/theme/tokens";

export default function MyPayLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: palette.surfaceAlt }, animation: "slide_from_right" }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="claims" />
      <Stack.Screen name="tax" />
      <Stack.Screen name="new-claim" />
      <Stack.Screen name="[runId]" />
    </Stack>
  );
}
