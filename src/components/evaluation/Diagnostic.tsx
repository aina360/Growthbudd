"use client";

/**
 * Evaluation → Diagnostic. Two levels. Level 1 is the 20-scenario check
 * "Is your practice automatic, partial, or still running on memory?": a title
 * page (name, firm, begin, blank PDF), one scenario at a time with the answer
 * saved as you go, and a result with the filled PDF. Level 2 is not written yet.
 *
 * Answers live in this browser only (localStorage); nothing is sent to or kept
 * in the CRM. The questions and the scoring are in src/lib/evaluation/diagnostic.ts.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Copy, Download, RotateCcw } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import {
  type Answers, type Band, BAND_LABEL, BAND_LINE, OPTION_LETTERS, PARAMS, QUESTIONS, TOTAL_QUESTIONS,
  answeredCount, blankAnswers, cleanAnswers, positionInParam, questionsOf, scoreDiagnostic,
} from "@/lib/evaluation/diagnostic";
import { diagnosticBlankPayload, diagnosticFilledPayload, diagnosticSummary } from "@/lib/evaluation/pdf-blocks";
import { TextInput, usePdfDownload, type Prepared } from "./shared";

const STORE_KEY = "aina.evaluation.diagnostic.level1";

type Stage = "intro" | "quiz" | "result";
type Saved = { stage: Stage; name: string; firm: string; answers: Answers; index: number };

const BAND_TONE: Record<Band, BadgeTone> = { automatic: "success", partial: "warning", memory: "danger" };
const BAND_BAR: Record<Band, string> = { automatic: "bg-emerald-600", partial: "bg-amber-500", memory: "bg-rose-500" };

function readSaved(): Saved | null {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw);
    const stage: Stage = j.stage === "quiz" || j.stage === "result" ? j.stage : "intro";
    const index = Number.isInteger(j.index) ? Math.min(TOTAL_QUESTIONS - 1, Math.max(0, j.index)) : 0;
    return {
      stage,
      name: typeof j.name === "string" ? j.name : "",
      firm: typeof j.firm === "string" ? j.firm : "",
      answers: cleanAnswers(j.answers),
      index,
    };
  } catch {
    return null;
  }
}

function writeSaved(v: Saved) {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(v));
  } catch {
    /* private window or blocked storage: the test still works, it just is not remembered */
  }
}

function clearSaved() {
  try {
    window.localStorage.removeItem(STORE_KEY);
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

      {/* Level 1 stays mounted so a half-finished test is still there after a look at Level 2. */}
      <div hidden={level !== 1}>
        <LevelOne prepared={prepared} firmName={firmName} />
      </div>
      {level === 2 && (
        <div className="card-surface p-8 max-w-2xl">
          <p className="text-2xs uppercase tracking-wide text-muted-foreground font-semibold">Level 2</p>
          <h2 className="text-lg font-semibold mt-1">Not ready yet</h2>
          <p className="text-sm text-muted-foreground mt-2">
            Level 2 will go deeper than Level 1. Its questions have not been added yet. Start with Level 1 for now.
          </p>
          <div className="mt-4">
            <Button variant="secondary" size="sm" onClick={() => setLevel(1)}>Go to Level 1</Button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Level 1 ──────────────────────────────────────────────────────────────────

function LevelOne({ prepared, firmName }: { prepared: Prepared; firmName: string }) {
  const toast = useToast();
  const [ready, setReady] = useState(false);
  const [stage, setStage] = useState<Stage>("intro");
  const [name, setName] = useState(prepared.name);
  const [firm, setFirm] = useState(firmName);
  const [answers, setAnswers] = useState<Answers>(blankAnswers);
  const [index, setIndex] = useState(0);

  // Pick up a saved test once, after the first paint (storage does not exist on the server).
  useEffect(() => {
    const s = readSaved();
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
    if (ready) writeSaved({ stage, name, firm, answers, index });
  }, [ready, stage, name, firm, answers, index]);

  const who = useMemo(() => ({ name, firm }), [name, firm]);
  // The PDF letterhead is the firm's own; the typed name goes on the report as the person who took it.
  const pdfPrepared = useMemo<Prepared>(() => ({ ...prepared, name: name.trim() }), [prepared, name]);
  const { busy, download } = usePdfDownload(pdfPrepared);

  const result = useMemo(() => scoreDiagnostic(answers), [answers]);
  const firstOpen = answers.findIndex((a) => a === null);

  const begin = useCallback(() => {
    const at = answers.findIndex((a) => a === null);
    setIndex(at === -1 ? 0 : at);
    setStage("quiz");
  }, [answers]);

  const choose = (n: number, option: number) =>
    setAnswers((prev) => prev.map((v, i) => (i === n - 1 ? option : v)));

  const restart = () => {
    clearSaved();
    setAnswers(blankAnswers());
    setIndex(0);
    setStage("intro");
  };

  if (!ready) return <div className="card-surface p-8 max-w-2xl text-sm text-muted-foreground">Loading…</div>;

  // ── Title page ──
  if (stage === "intro") {
    const started = answeredCount(answers) > 0;
    return (
      <div className="card-surface p-6 sm:p-8 max-w-3xl">
        <p className="text-2xs uppercase tracking-wider font-semibold text-destructive">Diagnose your business automation level</p>
        <h2 className="text-2xl sm:text-3xl font-semibold leading-tight mt-2 max-w-xl">
          Is your practice automatic, partial, or still running on memory?
        </h2>
        <p className="text-sm text-muted-foreground mt-4 max-w-2xl leading-relaxed">
          20 real scenarios from a client-facing MFD/RIA practice — how leads are chased, how families are tracked, how tasks
          move through your team, and how the numbers reach you. Each of the three parameters below is covered by its most
          telling scenarios, so the result stays just as sharp with a shorter run. Answer honestly, not aspirationally.
        </p>

        <ol className="mt-6 border-t border-border">
          {PARAMS.map((p) => (
            <li key={p.key} className="flex items-baseline gap-4 py-3.5 border-b border-border">
              <span className="text-xs text-destructive font-medium tabular-nums w-6">{p.no}</span>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium">{p.name}</p>
                <p className="text-2xs text-muted-foreground mt-0.5">{p.tags}</p>
              </div>
              <span className="text-xs text-muted-foreground shrink-0">{questionsOf(p.key).length} scenarios</span>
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
            onClick={() => download(diagnosticBlankPayload(), "Diagnostic_Level_1_blank")}
          >
            Download blank copy (PDF)
          </Button>
          {started && (
            <Button variant="ghost" onClick={restart} icon={<RotateCcw className="size-4" aria-hidden />}>
              Start over
            </Button>
          )}
        </div>
        {started && (
          <p className="text-2xs text-muted-foreground mt-3">
            You have answered {answeredCount(answers)} of {TOTAL_QUESTIONS}. Your answers are kept in this browser only.
          </p>
        )}
      </div>
    );
  }

  // ── Result ──
  if (stage === "result") {
    const payload = diagnosticFilledPayload(answers, who);
    const summary = diagnosticSummary(answers, who);
    return (
      <div className="space-y-4 max-w-3xl">
        <div className="card-surface p-6">
          <p className="text-2xs uppercase tracking-wider font-semibold text-muted-foreground">Your result</p>
          <div className="flex flex-wrap items-end gap-x-4 gap-y-2 mt-2">
            <span className="text-5xl font-semibold tabular-nums leading-none">{result.pct}%</span>
            <Badge tone={BAND_TONE[result.band]} raw dot>{BAND_LABEL[result.band]}</Badge>
          </div>
          <p className="text-sm text-muted-foreground mt-3">{BAND_LINE[result.band]}</p>
          {(name.trim() || firm.trim()) && (
            <p className="text-2xs text-muted-foreground mt-2">{[name.trim(), firm.trim()].filter(Boolean).join(" · ")}</p>
          )}

          <div className="mt-5 space-y-3.5">
            {result.byParam.map((p) => (
              <div key={p.param.key}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span>{p.param.name}</span>
                  <span className="tabular-nums text-muted-foreground">
                    <span className="font-semibold text-foreground">{p.pct}%</span> · {BAND_LABEL[p.band]}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-secondary mt-1.5 overflow-hidden" role="img" aria-label={`${p.param.name}: ${p.pct} percent`}>
                  <div className={`h-full rounded-full ${BAND_BAR[p.band]}`} style={{ width: `${p.pct}%` }} />
                </div>
              </div>
            ))}
          </div>
          <p className="text-2xs text-muted-foreground mt-4">
            Each answer is worth 0 to 3 points. 75% and above is automatic, 40% to 74% is partial, below 40% is running on memory.
          </p>
        </div>

        <div className="card-surface p-6">
          <h3 className="text-sm font-semibold">Where it still depends on people</h3>
          {result.weakSpots.length === 0 ? (
            <p className="text-sm text-muted-foreground mt-2">You did not answer A or B anywhere. Nothing here depends only on memory.</p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground mt-1">The scenarios where you answered A or B. Start with the first one.</p>
              <ul className="mt-3 divide-y divide-border">
                {result.weakSpots.map(({ q, chosen }) => (
                  <li key={q.n} className="py-2.5 text-sm">
                    <span className="text-2xs text-muted-foreground tabular-nums mr-2">Q{q.n}</span>
                    <span className="font-medium">{q.title}</span>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      You chose {OPTION_LETTERS[chosen]}: {q.options[chosen]}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            icon={<Download className="size-4" aria-hidden />}
            loading={busy}
            disabled={!payload}
            onClick={() => download(payload, `${name.trim() || "Diagnostic"}-Level_1_filled`)}
          >
            Download filled copy (PDF)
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
          <Button variant="ghost" icon={<ArrowLeft className="size-4" aria-hidden />} onClick={() => { setIndex(TOTAL_QUESTIONS - 1); setStage("quiz"); }}>
            Change answers
          </Button>
          <Button variant="ghost" icon={<RotateCcw className="size-4" aria-hidden />} onClick={restart}>
            Take it again
          </Button>
        </div>
      </div>
    );
  }

  // ── One scenario at a time ──
  const q = QUESTIONS[index];
  const pos = positionInParam(q);
  const chosen = answers[q.n - 1];
  const last = index === TOTAL_QUESTIONS - 1;
  const param = PARAMS.find((p) => p.key === q.param)!;

  return (
    <div className="max-w-3xl space-y-5">
      {/* Progress: one dash per scenario, grouped by part. You can go back to any answered one. */}
      <div>
        <div className="flex gap-3" aria-label={`Question ${q.n} of ${TOTAL_QUESTIONS}`}>
          {PARAMS.map((p) => {
            const qs = questionsOf(p.key);
            return (
              <div key={p.key} className="flex gap-1" style={{ flex: qs.length }}>
                {qs.map((x) => {
                  const done = answers[x.n - 1] !== null;
                  const now = x.n === q.n;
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
                      <span className={`block h-1 rounded-full ${now ? "bg-foreground" : done ? "bg-primary" : "bg-border"}`} />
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
              style={{ flex: questionsOf(p.key).length }}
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
          <span className="text-destructive font-semibold">Q{q.n} / {TOTAL_QUESTIONS}</span>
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
            {last ? "See result" : "Next"}
          </Button>
        </div>
      </div>
    </div>
  );
}
