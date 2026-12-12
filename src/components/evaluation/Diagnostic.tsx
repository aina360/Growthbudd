"use client";

/**
 * Evaluation → Diagnostic. Two levels of the same check, "Is your practice
 * automatic, partial, or still running on memory?". Level 1 asks the 20 most
 * telling scenarios, Level 2 all 60 (20 in each part). Each level is a title
 * page (name, firm, begin, blank PDF), one scenario at a time with the answer
 * saved as you go, and a result with the filled PDF.
 *
 * Answers live in this browser only (localStorage, one key a level); nothing is
 * sent to or kept in the CRM. The questions and the scoring are in
 * src/lib/evaluation/diagnostic.ts (Level 1, the scoring) and diagnostic-level2.ts.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Copy, Download, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import {
  type Answers, OPTION_LETTERS, PARAMS,
  answeredCount, blankAnswers, cleanAnswers, positionInParam, questionsOf, scoreDiagnostic,
} from "@/lib/evaluation/diagnostic";
import { DiagnosticResultView } from "./DiagnosticResult";
import {
  type DiagnosticLevel, diagnosticBlankPayload, diagnosticFilledPayload, diagnosticSummary, questionsFor,
} from "@/lib/evaluation/pdf-blocks";
import { TextInput, usePdfDownload, type Prepared } from "./shared";

const storeKey = (level: DiagnosticLevel) => `aina.evaluation.diagnostic.level${level}`;

/** The words on each level's title page. */
const INTRO: Record<DiagnosticLevel, { lead: string; body: string; note: string }> = {
  1: {
    lead: "Diagnose your business automation level",
    body:
      "20 real scenarios from a client-facing MFD/RIA practice — how leads are chased, how families are tracked, how tasks move through your team, and how the numbers reach you. Each of the three parameters below is covered by its most telling scenarios, so the result stays just as sharp with a shorter run. Answer honestly, not aspirationally.",
    note: "",
  },
  2: {
    lead: "Level 2 · The full diagnostic",
    body:
      "All 60 scenarios, twenty in each of the three parts below. Level 1 asks the most telling ones; this one asks every one, so each score rests on twenty answers and the weak spots show up in detail. Answer honestly, not aspirationally.",
    note: "Takes about 15 minutes. You can stop and carry on later: your answers are saved as you go.",
  },
};

type Stage = "intro" | "quiz" | "result";
type Saved = { stage: Stage; name: string; firm: string; answers: Answers; index: number };

function readSaved(level: DiagnosticLevel): Saved | null {
  const total = questionsFor(level).length;
  try {
    const raw = window.localStorage.getItem(storeKey(level));
    if (!raw) return null;
    const j = JSON.parse(raw);
    const stage: Stage = j.stage === "quiz" || j.stage === "result" ? j.stage : "intro";
    const index = Number.isInteger(j.index) ? Math.min(total - 1, Math.max(0, j.index)) : 0;
    return {
      stage,
      name: typeof j.name === "string" ? j.name : "",
      firm: typeof j.firm === "string" ? j.firm : "",
      answers: cleanAnswers(j.answers, questionsFor(level)),
      index,
    };
  } catch {
    return null;
  }
}

function writeSaved(level: DiagnosticLevel, v: Saved) {
  try {
    window.localStorage.setItem(storeKey(level), JSON.stringify(v));
  } catch {
    /* private window or blocked storage: the test still works, it just is not remembered */
  }
}

function clearSaved(level: DiagnosticLevel) {
  try {
    window.localStorage.removeItem(storeKey(level));
  } catch {
    /* nothing to clear */
  }
}

// ── The two levels ───────────────────────────────────────────────────────────

export function Diagnostic({ prepared, firmName }: { prepared: Prepared; firmName: string }) {
  const [level, setLevel] = useState<1 | 2>(1);

  return (
    <div className="space-y-5">
      <div role="group" aria-label="Diagnostic level" className="inline-flex rounded-lg bg-secondary p-1 gap-1">
        {([1, 2] as const).map((l) => (
          <button
            key={l}
            type="button"
            aria-pressed={level === l}
            onClick={() => setLevel(l)}
            className={`px-4 py-1.5 text-sm rounded-md transition-colors ${
              level === l ? "bg-background font-semibold shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Level {l}
          </button>
        ))}
      </div>

      {/* Both levels stay mounted so a half-finished test is still there after a look at the other. */}
      <div hidden={level !== 1}>
        <LevelRunner level={1} prepared={prepared} firmName={firmName} />
      </div>
      <div hidden={level !== 2}>
        <LevelRunner level={2} prepared={prepared} firmName={firmName} />
      </div>
    </div>
  );
}

// ── One level: title page, the scenarios, the result ──────────────────────────

function LevelRunner({ level, prepared, firmName }: { level: DiagnosticLevel; prepared: Prepared; firmName: string }) {
  const toast = useToast();
  const questions = useMemo(() => questionsFor(level), [level]);
  const total = questions.length;
  const intro = INTRO[level];
  const jumpable = total <= 30;
  const [ready, setReady] = useState(false);
  const [stage, setStage] = useState<Stage>("intro");
  const [name, setName] = useState(prepared.name);
  const [firm, setFirm] = useState(firmName);
  const [answers, setAnswers] = useState<Answers>(() => blankAnswers(questions));
  const [index, setIndex] = useState(0);

  // Pick up a saved test once, after the first paint (storage does not exist on the server).
  useEffect(() => {
    const s = readSaved(level);
    if (s) {
      setStage(s.stage);
      setName(s.name || prepared.name);
      setFirm(s.firm || firmName);
      setAnswers(s.answers);
      setIndex(s.index);
    }
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (ready) writeSaved(level, { stage, name, firm, answers, index });
  }, [ready, level, stage, name, firm, answers, index]);

  const who = useMemo(() => ({ name, firm }), [name, firm]);
  // The PDF letterhead is the firm's own; the typed name goes on the report as the person who took it.
  const pdfPrepared = useMemo<Prepared>(() => ({ ...prepared, name: name.trim() }), [prepared, name]);
  const { busy, download } = usePdfDownload(pdfPrepared);

  const result = useMemo(() => scoreDiagnostic(answers, questions), [answers, questions]);
  const firstOpen = answers.findIndex((a) => a === null);

  const begin = useCallback(() => {
    const at = answers.findIndex((a) => a === null);
    setIndex(at === -1 ? 0 : at);
    setStage("quiz");
  }, [answers]);

  const choose = (n: number, option: number) =>
    setAnswers((prev) => prev.map((v, i) => (i === n - 1 ? option : v)));

  const restart = () => {
    clearSaved(level);
    setAnswers(blankAnswers(questions));
    setIndex(0);
    setStage("intro");
  };

  if (!ready) return <div className="card-surface p-8 max-w-2xl text-sm text-muted-foreground">Loading…</div>;

  // ── Title page ──
  if (stage === "intro") {
    const started = answeredCount(answers) > 0;
    return (
      <div className="card-surface p-6 sm:p-8 max-w-3xl">
        <p className="text-2xs uppercase tracking-wider font-semibold text-destructive">{intro.lead}</p>
        <h2 className="text-2xl sm:text-3xl font-semibold leading-tight mt-2 max-w-xl">
          Is your practice automatic, partial, or still running on memory?
        </h2>
        <p className="text-sm text-muted-foreground mt-4 max-w-2xl leading-relaxed">{intro.body}</p>

        <ol className="mt-6 border-t border-border">
          {PARAMS.map((p) => (
            <li key={p.key} className="flex items-baseline gap-4 py-3.5 border-b border-border">
              <span className="text-xs text-destructive font-medium tabular-nums w-6">{p.no}</span>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium">{p.name}</p>
                <p className="text-2xs text-muted-foreground mt-0.5">{p.tags}</p>
              </div>
              <span className="text-xs text-muted-foreground shrink-0">{questionsOf(p.key, questions).length} scenarios</span>
            </li>
          ))}
        </ol>

        <div className="grid gap-3 sm:grid-cols-2 mt-6">
          <TextInput label="Your name (optional)" value={name} onChange={setName} />
          <TextInput label="Practice / firm name (optional)" value={firm} onChange={setFirm} />
        </div>

        <div className="flex flex-wrap items-center gap-2 mt-6">
          <Button variant="primary" onClick={begin} icon={<ArrowRight className="size-4" aria-hidden />}>
            {started ? "Continue assessment" : "Begin assessment"}
          </Button>
          <Button
            variant="secondary"
            icon={<Download className="size-4" aria-hidden />}
            loading={busy}
            onClick={() => download(diagnosticBlankPayload(level), `Diagnostic_Level_${level}_blank`)}
          >
            Download blank copy (PDF)
          </Button>
          {started && (
            <Button variant="ghost" onClick={restart} icon={<RotateCcw className="size-4" aria-hidden />}>
              Start over
            </Button>
          )}
        </div>
        {started ? (
          <p className="text-2xs text-muted-foreground mt-3">
            You have answered {answeredCount(answers)} of {total}. Your answers are kept in this browser only.
          </p>
        ) : (
          intro.note && <p className="text-2xs text-muted-foreground mt-3">{intro.note}</p>
        )}
      </div>
    );
  }

  // ── Result ──
  if (stage === "result") {
    const payload = diagnosticFilledPayload(answers, who, level);
    const summary = diagnosticSummary(answers, who, level);
    return (
      <DiagnosticResultView
        result={result}
        level={level}
        name={name}
        firm={firm}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              icon={<Download className="size-4" aria-hidden />}
              loading={busy}
              disabled={!payload}
              onClick={() => download(payload, `${name.trim() || "Diagnostic"}-Level_${level}_result`)}
            >
              Download PDF result
            </Button>
            <Button
              variant="secondary"
              icon={<Copy className="size-4" aria-hidden />}
              disabled={!summary}
              onClick={async () => {
                if (!summary) return;
                try {
                  await navigator.clipboard.writeText(summary);
                  toast.success("Summary copied.");
                } catch {
                  toast.error("Could not copy. Your browser may have blocked it.");
                }
              }}
            >
              Copy summary
            </Button>
            <Button variant="ghost" icon={<ArrowLeft className="size-4" aria-hidden />} onClick={() => { setIndex(total - 1); setStage("quiz"); }}>
              Change answers
            </Button>
            <Button variant="ghost" icon={<RotateCcw className="size-4" aria-hidden />} onClick={restart}>
              Retake the diagnostic
            </Button>
          </div>
        }
      />
    );
  }

  // ── One scenario at a time ──
  const q = questions[index];
  const pos = positionInParam(q, questions);
  const chosen = answers[q.n - 1];
  const last = index === total - 1;
  const param = PARAMS.find((p) => p.key === q.param)!;

  return (
    <div className="max-w-3xl space-y-5">
      {/* Progress: one dash per scenario, grouped by part. You can go back to any answered one. */}
      <div>
        <div className="flex gap-3" aria-label={`Question ${q.n} of ${total}`}>
          {PARAMS.map((p) => {
            const qs = questionsOf(p.key, questions);
            return (
              <div key={p.key} className="flex gap-1" style={{ flex: qs.length }}>
                {qs.map((x) => {
                  const done = answers[x.n - 1] !== null;
                  const now = x.n === q.n;
                  const dash = <span className={`block h-1 rounded-full ${now ? "bg-foreground" : done ? "bg-primary" : "bg-border"}`} />;
                  // Sixty tiny buttons would be too small to press. Level 2 shows its progress; Back goes one step.
                  if (!jumpable) return <span key={x.n} className="flex-1 py-1.5" aria-current={now ? "step" : undefined}>{dash}</span>;
                  const reachable = firstOpen === -1 || x.n - 1 <= firstOpen;
                  return (
                    <button
                      key={x.n}
                      type="button"
                      disabled={!reachable}
                      onClick={() => setIndex(x.n - 1)}
                      aria-label={`Question ${x.n}${done ? ", answered" : ""}`}
                      aria-current={now ? "step" : undefined}
                      className="group flex-1 py-1.5 disabled:cursor-not-allowed"
                    >
                      {dash}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
        <div className="flex gap-3 mt-1">
          {PARAMS.map((p) => (
            <p
              key={p.key}
              style={{ flex: questionsOf(p.key, questions).length }}
              className={`text-2xs truncate ${p.key === q.param ? "text-destructive font-medium" : "text-muted-foreground"}`}
            >
              {p.name}
            </p>
          ))}
        </div>
        <p className="text-2xs text-muted-foreground text-center mt-1">Saved as you answer</p>
      </div>

      <div className="card-surface p-6 sm:p-7">
        <p className="text-2xs uppercase tracking-wide text-muted-foreground">
          <span className="text-destructive font-semibold">Q{q.n} / {total}</span>
          <span className="mx-2">·</span>
          {param.name} — {pos.at} of {pos.of}
        </p>
        <h2 className="text-xl font-semibold mt-2">{q.title}</h2>
        <p className="text-sm text-muted-foreground mt-3 pl-3 border-l-2 border-border leading-relaxed">{q.prompt}</p>

        <div role="radiogroup" aria-label={q.title} className="mt-5 space-y-2.5">
          {q.options.map((text, k) => {
            const on = chosen === k;
            return (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => choose(q.n, k)}
                className={`w-full text-left flex items-start gap-3 rounded-lg border px-4 py-3 text-sm transition-colors ${
                  on ? "border-primary bg-primary/5" : "border-border hover:border-primary/50 hover:bg-secondary/50"
                }`}
              >
                <span
                  aria-hidden
                  className={`mt-0.5 grid place-items-center size-5 rounded-full border text-2xs font-semibold shrink-0 ${
                    on ? "bg-primary border-primary text-primary-foreground" : "border-border text-muted-foreground"
                  }`}
                >
                  {on ? <Check className="size-3" /> : OPTION_LETTERS[k]}
                </span>
                <span className="leading-snug">{text}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between mt-6">
          <Button
            variant="ghost"
            icon={<ArrowLeft className="size-4" aria-hidden />}
            onClick={() => (index === 0 ? setStage("intro") : setIndex(index - 1))}
          >
            Back
          </Button>
          <Button
            variant="primary"
            disabled={chosen === null}
            onClick={() => {
              if (!last) return setIndex(index + 1);
              if (answers.some((a) => a === null)) return setIndex(answers.findIndex((a) => a === null));
              setStage("result");
            }}
          >
            {last ? "See my results" : "Next"}
          </Button>
        </div>
      </div>
    </div>
  );
}
