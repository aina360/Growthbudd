import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  Clock,
  ExternalLink,
  Lightbulb,
  ListOrdered,
  MessageCircleQuestion,
  Target,
} from "lucide-react";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { buttonClass } from "@/components/ui/button-class";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { getLesson, lessonKey, publicQuiz } from "@/lib/academy/catalog";
import { loadMyProgress } from "@/lib/academy/progress";
import { GuideSection, Rich } from "@/components/academy/AcademyShared";
import { LessonVideo, LessonQuiz } from "@/components/academy/LessonClient";

export const dynamic = "force-dynamic";

export default async function AcademyLessonPage({
  params,
}: {
  params: Promise<{ trackKey: string; lessonSlug: string }>;
}) {
  const { trackKey, lessonSlug } = await params;
  const found = getLesson(trackKey, lessonSlug);
  if (!found) notFound();
  const { track, lesson, index } = found;
  const key = lessonKey(track, lesson);
  const session = await requireSession();
  const { byLesson } = await withTenant(session.tenantId, (tx) =>
    loadMyProgress(tx, session.tenantId, session.userId),
  );
  const progress = byLesson.get(key);
  const prev = track.lessons[index - 1];
  const next = track.lessons[index + 1];

  return (
    <div className="max-w-3xl space-y-5">
      <PageHeaderCard
        breadcrumb={[
          { label: "AINA Academy", href: "/dashboard/academy" },
          {
            label: track.title.split(":")[0],
            href: `/dashboard/academy/${track.key}`,
          },
          { label: lesson.title },
        ]}
        title={lesson.title}
      >
        <div className="mt-1.5 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <span>
            Lesson {index + 1} of {track.lessons.length}
          </span>
          <span className="inline-flex items-center gap-1">
            <Clock className="size-3.5" />
            {lesson.minutes} min
          </span>
        </div>
      </PageHeaderCard>

      <LessonVideo
        lessonKey={key}
        title={lesson.title}
        video={lesson.video ?? null}
        startAt={progress?.videoPosition ?? 0}
      />

      <section className="card-surface space-y-3 p-5 sm:p-6 text-sm leading-relaxed">
        <h2 className="section-title flex items-center gap-2">
          <ListOrdered className="size-4 text-primary" /> Steps
        </h2>
        <ol className="space-y-2">
          {lesson.steps.map((st, i) => (
            <li key={i} className="flex gap-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/10 text-2xs font-semibold text-primary tabular-nums">
                {i + 1}
              </span>
              <span className="pt-0.5">
                <Rich text={st} />
              </span>
            </li>
          ))}
        </ol>
        {lesson.tip && (
          <p className="flex gap-2 rounded-lg bg-secondary/70 p-3">
            <Lightbulb className="mt-0.5 size-4 shrink-0 text-amber-500" />
            <span><span className="font-medium">Tip:</span> {lesson.tip}</span>
          </p>
        )}
        {lesson.openIn && (
          <Link
            href={lesson.openIn.href}
            className={buttonClass("secondary", "sm")}
          >
            <ExternalLink className="size-4" /> {lesson.openIn.label}
          </Link>
        )}
      </section>

      <details className="card-surface group text-sm leading-relaxed">
        <summary className="flex cursor-pointer list-none items-center gap-2 p-5 font-medium sm:px-6">
          <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />{" "}
          More details
        </summary>
        <div className="space-y-7 border-t border-border p-5 sm:p-6">
          {lesson.terms && lesson.terms.length > 0 && (
            <section className="space-y-3">
              <h2 className="section-title flex items-center gap-2">
                <BookOpen className="size-4 text-primary" /> Key terms
              </h2>
              <dl className="grid gap-2 sm:grid-cols-2">
                {lesson.terms.map((w) => (
                  <div
                    key={w.term}
                    className="rounded-lg bg-secondary/70 p-3 text-sm"
                  >
                    <dt className="font-semibold">{w.term}</dt>
                    <dd className="mt-0.5 text-muted-foreground">
                      {w.meaning}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          <GuideSection
            title="What it is"
            icon={<BookOpen className="size-4 text-primary" />}
          >
            <p>
              <Rich text={lesson.what} />
            </p>
          </GuideSection>

          <GuideSection
            title="Why it matters"
            icon={<Target className="size-4 text-primary" />}
          >
            <ul className="space-y-2">
              {lesson.why.map((w, i) => (
                <li key={i} className="flex gap-2.5">
                  <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary" />
                  <span>
                    <Rich text={w} />
                  </span>
                </li>
              ))}
            </ul>
          </GuideSection>

          <GuideSection
            title={`Example: ${lesson.example.title}`}
            icon={<Lightbulb className="size-4 text-amber-500" />}
          >
            <div className="space-y-2 rounded-lg bg-secondary/70 p-4">
              {lesson.example.body.map((p, i) => (
                <p key={i}>
                  <Rich text={p} />
                </p>
              ))}
            </div>
          </GuideSection>

          <GuideSection
            title="What do you do when…"
            icon={<MessageCircleQuestion className="size-4 text-primary" />}
          >
            <div className="grid gap-3">
              {lesson.scenarios.map((s, i) => (
                <div key={i} className="rounded-lg border border-border p-3.5">
                  <div className="font-medium">{s.situation}</div>
                  <div className="mt-1 text-muted-foreground">
                    <Rich text={s.action} />
                  </div>
                </div>
              ))}
            </div>
          </GuideSection>

          <GuideSection
            title="Common mistakes"
            icon={<AlertTriangle className="size-4 text-amber-500" />}
          >
            <ul className="space-y-2">
              {lesson.mistakes.map((m, i) => (
                <li key={i} className="rounded-lg bg-warning/5 p-3">
                  <div className="font-medium">{m.mistake}</div>
                  <div className="text-muted-foreground">{m.cost}</div>
                </li>
              ))}
            </ul>
          </GuideSection>
        </div>
      </details>

      <LessonQuiz
        lessonKey={key}
        questions={publicQuiz(lesson.quiz)}
        initial={{
          bestPct: progress?.quizBestPct ?? null,
          passed: !!progress?.passed,
          attempts: progress?.quizAttempts ?? 0,
        }}
        nextHref={
          next
            ? `/dashboard/academy/${track.key}/${next.slug}`
            : `/dashboard/academy/${track.key}`
        }
        nextLabel={next ? `Next: ${next.title}` : "Back to the track"}
      />

      <nav className="flex flex-wrap items-center justify-between gap-3">
        {prev ? (
          <Link
            href={`/dashboard/academy/${track.key}/${prev.slug}`}
            className={buttonClass("ghost", "sm")}
          >
            <ChevronLeft className="size-4" /> {prev.title}
          </Link>
        ) : (
          <span />
        )}
        {next && (
          <Link
            href={`/dashboard/academy/${track.key}/${next.slug}`}
            className={buttonClass("ghost", "sm")}
          >
            {next.title} <ArrowRight className="size-4" />
          </Link>
        )}
      </nav>
    </div>
  );
}
