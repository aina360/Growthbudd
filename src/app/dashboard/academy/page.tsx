import Link from "next/link";
import { Award, ChevronRight, Clock, PlayCircle, Users } from "lucide-react";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/button-class";
import { DownloadButton } from "@/components/common/SecureLinkButtons";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { isForRoles, TRACKS } from "@/lib/academy/catalog";
import { loadMyProgress, trackStats } from "@/lib/academy/progress";
import { canSeeAcademyReport } from "@/lib/academy/access";
import type { Track } from "@/lib/academy/types";
import { ProgressRing, TrackIcon } from "@/components/academy/AcademyShared";
import { AcademySearch, type SearchEntry } from "@/components/academy/AcademySearch";

export const dynamic = "force-dynamic";

/** AINA Academy — every training track, the person's progress and certificates. */
export default async function AcademyPage() {
  const session = await requireSession();
  const { byLesson, certificates } = await withTenant(session.tenantId, (tx) => loadMyProgress(tx, session.tenantId, session.userId));

  const stats = new Map(TRACKS.map((t) => [t.key, trackStats(t, byLesson)]));
  const forYou = TRACKS.filter((t) => isForRoles(t, session.roles));
  const others = TRACKS.filter((t) => !forYou.includes(t));

  // Continue: the first track you started and have not finished, else the first one for you.
  const resume =
    forYou.concat(others).find((t) => { const s = stats.get(t.key)!; return s.started && !s.done && s.next; }) ??
    forYou.find((t) => { const s = stats.get(t.key)!; return !s.done && s.next; });
  const resumeLesson = resume ? stats.get(resume.key)!.next! : null;

  const search: SearchEntry[] = TRACKS.flatMap((t) =>
    t.lessons.map((l) => ({
      href: `/dashboard/academy/${t.key}/${l.slug}`,
      title: l.title,
      track: t.title,
      text: [l.hook, l.what, ...l.why, ...l.scenarios.map((s) => s.situation), ...l.quiz.map((q) => q.q)].join(" "),
    }))
  );

  const earned = TRACKS.filter((t) => certificates.has(t.key));

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeaderCard
        title="AINA Academy"
        actions={
          canSeeAcademyReport(session) ? (
            <Link href="/dashboard/academy/team" className={buttonClass("secondary", "sm")}>
              <Users className="size-4" /> Team progress
            </Link>
          ) : undefined
        }
      />

      {resume && resumeLesson && (
        <Link
          href={`/dashboard/academy/${resume.key}/${resumeLesson.slug}`}
          className="card-surface flex flex-wrap items-center gap-4 p-5 hover:border-primary/40 transition-colors"
        >
          <span className="hidden size-12 place-items-center rounded-xl bg-primary/10 text-primary sm:grid">
            <PlayCircle className="size-6" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {stats.get(resume.key)!.started ? "Continue" : "Start with"} · {resume.title}
            </div>
            <div className="mt-0.5 text-lg font-semibold">{resumeLesson.title}</div>
          </div>
          <span className="hidden sm:block">
            <span className={buttonClass("primary")}>
              {stats.get(resume.key)!.started ? "Continue" : "Start"} <ChevronRight className="size-4" />
            </span>
          </span>
        </Link>
      )}

      <AcademySearch entries={search} />

      <TrackGrid title="For you" tracks={forYou} stats={stats} />
      {others.length > 0 && <TrackGrid title="All tracks" tracks={others} stats={stats} />}

      {earned.length > 0 && (
        <section className="space-y-3">
          <h2 className="section-title">My certificates</h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {earned.map((t) => {
              const c = certificates.get(t.key)!;
              return (
                <li key={t.key} className="card-surface flex items-center gap-3 p-4">
                  <Award className="size-6 shrink-0 text-amber-500" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{t.title}</div>
                    <div className="text-xs text-muted-foreground">Score {c.scorePct}% · No. {c.code}</div>
                  </div>
                  <DownloadButton url={`/api/academy/certificate/${t.key}`} className={buttonClass("secondary", "sm")}>
                    Download
                  </DownloadButton>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function TrackGrid({ title, tracks, stats }: { title: string; tracks: Track[]; stats: Map<string, ReturnType<typeof trackStats>> }) {
  return (
    <section className="space-y-3">
      <h2 className="section-title">{title}</h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {tracks.map((t) => {
          const s = stats.get(t.key)!;
          const minutes = t.lessons.reduce((a, l) => a + l.minutes, 0);
          const count = t.lessons.length || t.upcoming?.length || 0;
          return (
            <Link
              key={t.key}
              href={`/dashboard/academy/${t.key}`}
              className="card-surface card-equal flex flex-col gap-3 p-5 hover:border-primary/40 transition-colors"
            >
              <div className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <TrackIcon icon={t.icon} className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold leading-snug">{t.title}</div>
                  <div className="text-xs text-muted-foreground">{t.audience}</div>
                </div>
                {t.lessons.length > 0 && <ProgressRing done={s.passed} total={s.total} />}
              </div>
              <div className="mt-auto flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>{count} lessons</span>
                {minutes > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Clock className="size-3.5" /> {minutes} min
                  </span>
                )}
                {t.lessons.length === 0 ? (
                  <Badge tone="neutral" raw>Coming soon</Badge>
                ) : s.done ? (
                  <Badge tone="success" raw>Completed</Badge>
                ) : s.started ? (
                  <Badge tone="info" raw>In progress</Badge>
                ) : null}
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

