/**
 * A lesson's quiz. Answers are graded on the server (POST /api/academy/quiz) —
 * the app is sent the questions only. After submitting, each question shows the
 * right answer, your pick and why; a pass offers the next lesson, a miss offers
 * another try. Passing the last lesson of a track issues its certificate.
 */

import React, { useState } from "react";
import { View, Pressable, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import { Card } from "../../components/ui/Card";
import { Text } from "../../components/ui/Text";
import { Button } from "../../components/ui/Button";
import { toast } from "../../lib/toast";
import { errorMessage } from "../../lib/errors";
import { palette, spacing, radius, fontWeight } from "../../theme/tokens";
import { useSubmitQuiz, type QuizResult } from "./api";

export function LessonQuiz({
  lessonKey,
  questions,
  initial,
  next,
}: {
  lessonKey: string;
  questions: { q: string; options: string[] }[];
  initial: { bestPct: number | null; passed: boolean; attempts: number };
  next: { label: string; onPress: () => void };
}) {
  const submit = useSubmitQuiz();
  const [answers, setAnswers] = useState<Array<number | null>>(() => questions.map(() => null));
  const [result, setResult] = useState<QuizResult | null>(null);
  const [passedEver, setPassedEver] = useState(initial.passed);
  const allAnswered = answers.every((a) => a !== null);

  if (questions.length === 0) return null;

  const send = () => {
    if (!allAnswered || submit.isPending) return;
    submit.mutate(
      { lessonKey, answers },
      {
        onSuccess: (data) => {
          if (!data || typeof data !== "object") return;
          setResult(data);
          if (data.passed) setPassedEver(true);
          if (data.certificate) toast.success("Track complete — your certificate is ready.");
        },
        onError: (e) => toast.error(errorMessage(e, "Could not submit the quiz.")),
      }
    );
  };

  const retry = () => {
    setResult(null);
    setAnswers(questions.map(() => null));
  };

  return (
    <Card flat>
      <View style={styles.head}>
        <Text variant="heading">Quiz</Text>
        {passedEver ? (
          <View style={styles.passed}>
            <Feather name="check-circle" size={16} color={palette.success} />
            <Text variant="label" style={{ color: palette.success }}>Passed{initial.bestPct != null && !result ? ` · best ${initial.bestPct}%` : ""}</Text>
          </View>
        ) : initial.attempts > 0 && !result ? (
          <Text variant="caption" tone="muted">Best so far {initial.bestPct ?? 0}%</Text>
        ) : null}
      </View>

      {questions.map((q, qi) => {
        const g = result?.results?.[qi];
        return (
          <View key={qi} style={{ marginBottom: spacing.lg }}>
            <Text variant="body" style={{ color: palette.ink, fontWeight: fontWeight.medium, marginBottom: spacing.sm }}>
              <Text tone="muted">{qi + 1}. </Text>{q.q}
            </Text>
            <View style={{ gap: spacing.sm }} accessibilityRole="radiogroup">
              {q.options.map((opt, oi) => {
                const chosen = answers[qi] === oi;
                const isAnswer = !!g && g.answer === oi;
                const wrongPick = !!g && chosen && !g.correct;
                return (
                  <Pressable
                    key={oi}
                    disabled={!!g}
                    onPress={() => setAnswers((a) => a.map((v, i) => (i === qi ? oi : v)))}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: chosen, disabled: !!g }}
                    style={[
                      styles.option,
                      !g && chosen && styles.optionOn,
                      isAnswer && styles.optionRight,
                      wrongPick && styles.optionWrong,
                      !!g && !isAnswer && !wrongPick && { opacity: 0.7 },
                    ]}
                  >
                    <Feather
                      name={isAnswer ? "check-circle" : wrongPick ? "x-circle" : chosen ? "disc" : "circle"}
                      size={18}
                      color={isAnswer ? palette.success : wrongPick ? palette.danger : chosen ? palette.brand : palette.faint}
                    />
                    <Text variant="body" style={{ flex: 1, color: palette.ink }}>{opt}</Text>
                  </Pressable>
                );
              })}
            </View>
            {g ? <Text variant="secondary" style={styles.why}>{g.why}</Text> : null}
          </View>
        );
      })}

      {!result ? (
        <View style={{ gap: spacing.sm }}>
          <Button label="Submit answers" full loading={submit.isPending} disabled={!allAnswered} onPress={send} />
          {!allAnswered ? <Text variant="caption" tone="muted" center>Answer every question to submit.</Text> : null}
        </View>
      ) : (
        <View style={[styles.outcome, { backgroundColor: result.passed ? palette.successBg : palette.warningBg }]}>
          <Feather name={result.certificate ? "award" : result.passed ? "check-circle" : "rotate-ccw"} size={22} color={result.passed ? palette.success : palette.warning} />
          <View style={{ flex: 1 }}>
            <Text variant="subtitle">{result.pct}% — {result.passed ? "passed" : `you need ${result.passPct}% to pass`}</Text>
            {result.certificate ? <Text variant="caption" tone="muted">Track complete. Your certificate is on the Academy page.</Text> : null}
          </View>
          {result.passed ? <Button label={next.label} size="sm" onPress={next.onPress} /> : <Button label="Try again" size="sm" variant="secondary" onPress={retry} />}
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.lg, flexWrap: "wrap", gap: spacing.sm },
  passed: { flexDirection: "row", alignItems: "center", gap: 6 },
  option: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm, borderWidth: 1, borderColor: palette.line, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.md, minHeight: 48 },
  optionOn: { borderColor: palette.brand, backgroundColor: palette.brandLight },
  optionRight: { borderColor: palette.success, backgroundColor: palette.successBg },
  optionWrong: { borderColor: palette.danger, backgroundColor: palette.dangerBg },
  why: { marginTop: spacing.sm, backgroundColor: palette.surfaceSunken, borderRadius: radius.md, padding: spacing.md },
  outcome: { flexDirection: "row", alignItems: "center", gap: spacing.md, borderRadius: radius.md, padding: spacing.md, flexWrap: "wrap" },
});
