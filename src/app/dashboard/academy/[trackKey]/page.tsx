import Link from "next/link";
import { notFound } from "next/navigation";
import { Award, CheckCircle2, Circle, CircleDot, Clock, Video } from "lucide-react";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/button-class";
import { DownloadButton } from "@/components/common/SecureLinkButtons";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { getTrack, lessonKey } from "@/lib/academy/catalog";
import { loadMyProgress, trackStats } from "@/lib/academy/progress";
import { PASS_PCT } from "@/lib/academy/types";
import { ProgressRing, TrackIcon } from "@/components/academy/AcademyShared";

export const dynamic = "force-dynamic";

export default async function AcademyTrackPage({ params }: { params: Promise<{ trackKey: string }> }) {
  const { trackKey } = await params;
  const track = getTrack(trackKey);
  if (!track) notFound();
  const session = await requireSession();
  const { byLesson, certificates } = await withTenant(session.tenantId, (tx) => loadMyProgress(tx, session.tenantId, session.userId));
  const s = trackStats(track, byLesson);
  const cert = certificates.get(track.key);

  return (
    <div className="max-w-4xl space-y-5">
      <PageHeaderCard
        breadcrumb={[{ label: "AINA Academy", href: "/dashboard/academy" }, { label: track.title.split(":")[0] }]}
        title={
          <span className="inline-flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-lg bg-primary/10 text-primary">
              <TrackIcon icon={track.icon} className="size-5" />
            </span>
            {track.title}
          </span>
        }
        actions={track.lessons.length > 0 ? <ProgressRing done={s.passed} total={s.total} size={52} /> : undefined}
      >
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Badge tone="neutral" raw>{track.audience}</Badge>
        </div>
      </PageHeaderCard>

      {cert && (
        <div className="card-surface flex flex-wrap items-center gap-3 border-emerald-500/30 bg-emerald-500/5 p-4">
          <Award className="size-6 text-amber-500" />
          <div className="min-w-0 flex-1">
            <div className="font-medium">Track completed — certificate earned</div>
            <div className="text-xs text-muted-foreground">Average score {cert.scorePct}% · No. {cert.code}</div>
          </div>
          <DownloadButton url={`/api/academy/certificate/${track.key}`} className={buttonClass("primary", "sm")}>
            Download certificate
          </DownloadButton>
        </div>
      )}

      {track.lessons.length > 0 ? (
        <ol className="card-surface divide-y divide-border">
          {track.lessons.map((l, i) => {
            const p = byLesson.get(lessonKey(track, l));
            return (
              <li key={l.slug}>
                <Link href={`/dashboard/academy/${track.key}/${l.slug}`} className="flex items-start gap-3 px-4 py-3.5 hover:bg-secondary/50">
                  {p?.passed ? (
                    <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-500" aria-label="Passed" />
                  ) : p ? (
                    <CircleDot className="mt-0.5 size-5 shrink-0 text-primary" aria-label="Started" />
                  ) : (
                    <Circle className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-label="Not started" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">
                      <span className="mr-1.5 tabular-nums text-muted-foreground">{i + 1}.</span>
                      {l.title}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1"><Clock className="size-3.5" />{l.minutes} min</span>
                    {l.video && <span className="inline-flex items-center gap-1"><Video className="size-3.5" />Video</span>}
                    {p?.quizBestPct != null && (
                      <span className={p.quizBestPct >= PASS_PCT ? "text-emerald-600" : "text-amber-600"}>Quiz {p.quizBestPct}%</span>
                    )}
                  </div>
                </Link>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="card-surface p-5">
          <div className="mb-3 flex items-center gap-2">
            <Badge tone="neutral" raw>Coming soon</Badge>
            <span className="text-sm text-muted-foreground">Lessons being prepared</span>
          </div>
          <ol className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
            {(track.upcoming ?? []).map((t, i) => (
              <li key={t} className="flex gap-2 text-muted-foreground">
                <span className="tabular-nums">{i + 1}.</span>
                {t}
              </li>
            ))}
          </ol>
        </div>
      )}

      {track.lessons.length > 0 && (track.upcoming?.length ?? 0) > 0 && (
        <div className="card-surface p-4">
          <div className="mb-2 flex items-center gap-2">
            <Badge tone="neutral" raw>Coming soon</Badge>
          </div>
          <ul className="grid gap-x-6 gap-y-1 text-sm text-muted-foreground sm:grid-cols-2">
            {track.upcoming!.map((t) => <li key={t}>{t}</li>)}
          </ul>
        </div>
      )}

      {track.lessons.length > 0 && !cert && (
        <p className="text-sm text-muted-foreground">
          Pass every quiz ({PASS_PCT}%+) to get the certificate.
        </p>
      )}
    </div>
  );
}
