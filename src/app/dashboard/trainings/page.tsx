/** Team Trainings — what the team has been trained on, and what is coming up. */

import type { CSSProperties } from "react";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { BookOpenCheck, Plus } from "lucide-react";
import { withTenant } from "@/db/client";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { CompactFilterBar } from "@/components/common/CompactFilterBar";
import { EmptyState, InlineEmpty } from "@/components/common/EmptyState";
import { Pager } from "@/components/common/Pager";
import { rowsPerPage } from "@/lib/list-rows/server";
import { ExportButton } from "@/components/export/ExportButton";
import { AdvancedFilterButton } from "@/components/filter/AdvancedFilterButton";
import { Card } from "@/components/ui/Card";
import { buttonClass } from "@/components/ui/button-class";
import { TrainingsTable } from "@/components/trainings/tables";
import { TrainingTabs } from "@/components/trainings/TrainingTabs";
import { istToday } from "@/lib/dates/ist-input";
import { loadAdvancedFilterOptions } from "@/lib/filter/options";
import { mayEditTraining } from "@/lib/trainings/access";
import {
  isTrainingView, PAGE_SIZE as DEFAULT_ROWS, REPEAT_WARN_DAYS, TRAINING_CATEGORIES, TRAINING_MODES, TRAINING_STATUSES, TRAINING_VIEWS,
} from "@/lib/trainings/entry";
import { trainingBase, trainingConditions } from "@/lib/trainings/list-filter";
import { requireTrainingPage } from "@/lib/trainings/page";
import { listTrainings, teamOptions, trainingStats, type TrainingRow } from "@/lib/trainings/service";

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;

export default async function TrainingsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const { session, scope, canManage, context } = await requireTrainingPage();
  const PAGE_SIZE = await rowsPerPage("trainings", DEFAULT_ROWS);
  const sp = await searchParams;
  const params = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" && v ? [[k, v]] : [])));
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
  const view = isTrainingView(params.get("view")) ? params.get("view") : null;

  const { stats, list, team, advancedOptions } = await withTenant(session.tenantId, async (tx) => {
    const stats = await trainingStats(tx, session.tenantId, scope);
    const list = await listTrainings(tx, scope, trainingConditions(session.tenantId, scope, params), page, PAGE_SIZE);
    const team = canManage ? await teamOptions(tx, session.tenantId, scope) : [];
    const advancedOptions = await loadAdvancedFilterOptions(tx, "training", "team_trainings", sql.join(trainingBase(session.tenantId, scope), sql` AND `));
    return { stats, list, team, advancedOptions };
  }, context);

  const now = Date.now();
  const warnOn = new Date(now + REPEAT_WARN_DAYS * 86_400_000);
  const held = (r: TrainingRow) => r.status !== "cancelled" && new Date(r.startsAt).getTime() <= now;
  const rows = list.rows.map((r) => ({
    ...r,
    canEdit: canManage && mayEditTraining(scope, r),
    unmarked: held(r) && (r.status === "planned" || r.people > r.attended + r.absent),
    repeatDue: !!r.nextDue && r.nextDue <= istToday(warnOn),
  }));

  const tiles = [
    ...TRAINING_VIEWS.filter((v) => canManage || v.value === "upcoming" || v.value === "done").map((v) => ({
      key: v.value as string,
      label: v.value === "done" && !canManage ? "Attended this year" : v.label,
      value: String(stats[v.value]),
      warn: (v.value === "unmarked" || v.value === "due") && stats[v.value] > 0,
    })),
    { key: "", label: "Training hours this year", value: stats.hours === null ? "—" : String(Math.round(stats.hours * 10) / 10), warn: false },
  ];

  return (
    <div className="space-y-4">
      <PageHeaderCard
        title={canManage ? "Team Trainings" : "My Trainings"}
        actions={canManage && (
          <>
            <ExportButton module="trainings" />
            <Link href="/dashboard/trainings/new" className={buttonClass("primary")}>
              <Plus className="size-4" aria-hidden /> Add training
            </Link>
          </>
        )}
      />
      {canManage && <TrainingTabs />}

      {stats.all === 0 ? (
        <EmptyState
          icon={BookOpenCheck}
          title="No trainings yet"
          description={canManage ? "Record a training your team has attended, or plan the next one." : "Trainings you are put on appear here."}
          primary={canManage ? { label: "Add the first training", href: "/dashboard/trainings/new" } : undefined}
        />
      ) : (
        <>
          <div className="flex flex-wrap gap-3">
            {tiles.map((t) => {
              const inner = (
                <>
                  <div className="text-xs text-muted-foreground">{t.label}</div>
                  <div className={`mt-1 text-2xl font-bold tabular-nums ${t.warn ? "text-warning-foreground" : ""}`}>{t.value}</div>
                </>
              );
              const box = "card-surface min-w-36 flex-1 p-4";
              if (!t.key) return <div key="hours" className={box}>{inner}</div>;
              const on = view === t.key;
              return (
                <Link
                  key={t.key}
                  href={on ? "/dashboard/trainings" : `/dashboard/trainings?view=${t.key}`}
                  aria-current={on ? "true" : undefined}
                  className={`${box} transition hover:border-primary/40 ${on ? "border-primary ring-1 ring-primary" : ""}`}
                >
                  {inner}
                </Link>
              );
            })}
          </div>

          <CompactFilterBar
            totalCount={list.total}
            filters={[
              { type: "search", key: "q", placeholder: canManage ? "Topic, trainer, organisation or person…" : "Topic, trainer or organisation…" },
              { type: "multi", key: "category", label: "Type", options: [...TRAINING_CATEGORIES] },
              { type: "multi", key: "status", label: "Status", options: [...TRAINING_STATUSES] },
              { type: "multi", key: "mode", label: "Held", options: [...TRAINING_MODES] },
              { type: "date_range", key: "held", label: "Date" },
              ...(canManage ? [{ type: "select" as const, key: "person", label: "Person", options: team.map((t) => ({ value: t.id, label: t.name })) }] : []),
              { type: "flags", label: "More", options: [{ key: "mandatory", label: "Compulsory only" }] },
            ]}
            rightSlot={<AdvancedFilterButton subject="training" fieldOptions={advancedOptions} />}
          />
          <Card className="space-y-4 p-4 sm:p-5">
            <div style={{ "--table-scroll-h": "none" } as CSSProperties}>
              <TrainingsTable rows={rows} own={!canManage} empty={<InlineEmpty message="No training matches these filters." />} />
            </div>
            <Pager page={page} totalPages={Math.ceil(list.total / PAGE_SIZE)} total={list.total} pageSize={PAGE_SIZE} rows={{ list: "trainings", fallback: DEFAULT_ROWS }} />
          </Card>
        </>
      )}
    </div>
  );
}
