"use client";

/**
 * The interactive parts of an Academy lesson: the video (with a watch
 * heartbeat that resumes where you stopped) and the quiz (graded on the
 * server — the browser never has the answers before you submit).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Award, CheckCircle2, ChevronRight, Film, Loader2, RotateCcw, XCircle } from "lucide-react";
import { buttonClass } from "@/components/ui/button-class";
import { useToast } from "@/components/ui/Toast";
import { cn } from "@/lib/utils";

const BEAT_MS = 15_000;
const SPEEDS = [1, 1.25, 1.5];

export function LessonVideo({
  lessonKey,
  title,
  video,
  startAt,
}: {
  lessonKey: string;
  title: string;
  video: { version: number; seconds: number } | null;
  startAt: number;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const watched = useRef(0);
  const sent = useRef(0);
  const [speed, setSpeed] = useState(1);
  const src = `/api/academy/video/${encodeURIComponent(lessonKey)}`;

  const beat = useCallback(
    (done = false) => {
      const el = ref.current;
      if (!el) return;
      const w = Math.round(watched.current);
      if (!done && w === sent.current) return;
      sent.current = w;
      void fetch("/api/academy/progress", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lessonKey, watchedSeconds: w, position: Math.round(el.currentTime), done }),
        keepalive: true,
      }).catch(() => undefined);
    },
    [lessonKey]
  );

  useEffect(() => {
    const el = ref.current;
    if (!el || !video) return;
    let last = el.currentTime;
    const onTime = () => {
      const now = el.currentTime;
      if (now > last && now - last < 2) watched.current += now - last;
      last = now;
    };
    const onLoaded = () => {
      // Resume where you left off, unless that was the very end.
      if (startAt > 5 && startAt < el.duration - 5) el.currentTime = startAt;
      last = el.currentTime;
    };
    const onEnded = () => beat(true);
    el.addEventListener("timeupdate", onTime);
    el.addEventListener("loadedmetadata", onLoaded);
    el.addEventListener("ended", onEnded);
    const t = setInterval(() => beat(false), BEAT_MS);
    return () => {
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("loadedmetadata", onLoaded);
      el.removeEventListener("ended", onEnded);
      clearInterval(t);
      beat(false);
    };
  }, [video, startAt, beat]);

  useEffect(() => {
    if (ref.current) ref.current.playbackRate = speed;
  }, [speed]);

  if (!video) {
    return (
      <div className="card-surface flex aspect-video w-full flex-col items-center justify-center gap-2 bg-secondary/60 text-center">
        <Film className="size-8 text-muted-foreground" />
        <div className="font-medium">Video coming soon</div>
        <div className="max-w-sm px-4 text-sm text-muted-foreground">The written guide and quiz below cover everything in this lesson.</div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <video
        ref={ref}
        src={src}
        controls
        controlsList="nodownload"
        preload="metadata"
        playsInline
        className="aspect-video w-full rounded-xl border border-border bg-foreground"
        aria-label={title}
        /* Captions are burned into the video, as in the pilot the firm approved. */
      />
      <div className="flex items-center justify-end gap-1">
        <span className="mr-1 text-xs text-muted-foreground">Speed</span>
        <div className="dash-seg">
          {SPEEDS.map((s) => (
            <button key={s} type="button" aria-pressed={speed === s} onClick={() => setSpeed(s)}>
              {s}×
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

type Graded = { chosen: number | null; answer: number; correct: boolean; why: string };

export function LessonQuiz({
  lessonKey,
  questions,
  initial,
  nextHref,
  nextLabel,
}: {
  lessonKey: string;
  questions: { q: string; options: string[] }[];
  initial: { bestPct: number | null; passed: boolean; attempts: number };
  nextHref: string;
  nextLabel: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [answers, setAnswers] = useState<Array<number | null>>(() => questions.map(() => null));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ pct: number; passed: boolean; passPct: number; results: Graded[]; certificate: { code: string } | null } | null>(null);
  const [passedEver, setPassedEver] = useState(initial.passed);

  const allAnswered = answers.every((a) => a !== null);

  async function submit() {
    setBusy(true);
    try {
      const res = await fetch("/api/academy/quiz", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lessonKey, answers }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? "Could not submit the quiz");
      setResult(data);
      if (data.passed) setPassedEver(true);
      if (data.certificate) toast.success("Track complete — your certificate is ready");
      router.refresh();
    } catch (e: any) {
      toast.error(e?.message ?? "Could not submit the quiz");
    } finally {
      setBusy(false);
    }
  }

  function retry() {
    setResult(null);
    setAnswers(questions.map(() => null));
  }

  return (
    <section className="card-surface space-y-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="section-title">Quiz</h2>
        {passedEver ? (
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-600">
            <CheckCircle2 className="size-4" /> Passed{initial.bestPct != null && !result ? ` · best ${initial.bestPct}%` : ""}
          </span>
        ) : initial.attempts > 0 && !result ? (
          <span className="text-sm text-muted-foreground">Best so far {initial.bestPct ?? 0}%</span>
        ) : null}
      </div>

      <ol className="space-y-5">
        {questions.map((q, qi) => {
          const g = result?.results[qi];
          return (
            <li key={qi} className="space-y-2">
              <div className="font-medium">
                <span className="mr-1.5 tabular-nums text-muted-foreground">{qi + 1}.</span>
                {q.q}
              </div>
              <div className="grid gap-2">
                {q.options.map((opt, oi) => {
                  const chosen = answers[qi] === oi;
                  const isAnswer = g && g.answer === oi;
                  const wrongPick = g && chosen && !g.correct;
                  return (
                    <label
                      key={oi}
                      className={cn(
                        "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm transition-colors",
                        !g && (chosen ? "border-primary bg-primary/5" : "border-border hover:bg-secondary/50"),
                        g && isAnswer && "border-emerald-500/50 bg-emerald-500/10",
                        g && wrongPick && "border-destructive/40 bg-destructive/5",
                        g && !isAnswer && !wrongPick && "border-border opacity-70",
                        g && "cursor-default"
                      )}
                    >
                      <input
                        type="radio"
                        name={`q${qi}`}
                        className="mt-0.5"
                        checked={chosen}
                        disabled={!!g}
                        onChange={() => setAnswers((a) => a.map((v, i) => (i === qi ? oi : v)))}
                      />
                      <span className="flex-1">{opt}</span>
                      {g && isAnswer && <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />}
                      {wrongPick && <XCircle className="size-4 shrink-0 text-destructive" />}
                    </label>
                  );
                })}
              </div>
              {g && <p className="rounded-lg bg-secondary/70 px-3 py-2 text-sm text-muted-foreground">{g.why}</p>}
            </li>
          );
        })}
      </ol>

      {!result ? (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={submit} disabled={!allAnswered || busy} className={buttonClass("primary")}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
            Submit answers
          </button>
          {!allAnswered && <span className="text-sm text-muted-foreground">Answer every question to submit.</span>}
        </div>
      ) : (
        <div
          className={cn(
            "flex flex-wrap items-center gap-3 rounded-lg p-4",
            result.passed ? "bg-emerald-500/10" : "bg-warning/10"
          )}
        >
          {result.certificate ? <Award className="size-6 text-amber-500" /> : result.passed ? <CheckCircle2 className="size-6 text-emerald-600" /> : <RotateCcw className="size-6 text-amber-600" />}
          <div className="min-w-0 flex-1">
            <div className="font-semibold">
              {result.pct}% — {result.passed ? "passed" : `you need ${result.passPct}% to pass`}
            </div>
            {result.certificate && <div className="text-sm text-muted-foreground">Track complete. Your certificate is on the Academy page.</div>}
          </div>
          {!result.passed && (
            <button type="button" onClick={retry} className={buttonClass("secondary", "sm")}>
              <RotateCcw className="size-4" /> Try again
            </button>
          )}
          {result.passed && (
            <Link href={nextHref} className={buttonClass("primary", "sm")}>
              {nextLabel} <ChevronRight className="size-4" />
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
