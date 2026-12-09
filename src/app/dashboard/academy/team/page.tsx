import { redirect } from "next/navigation";
import { Award } from "lucide-react";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { EmptyState } from "@/components/common/EmptyState";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { primaryRoleLabel } from "@/lib/auth/rbac";
import { isForRoles, lessonKey, openTracks } from "@/lib/academy/catalog";
import { canSeeAcademyReport } from "@/lib/academy/access";
import { loadTeamProgress } from "@/lib/academy/progress";
import { formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

/** AINA Academy → Team progress: who has passed what, for the owner / training admin. */
export default async function AcademyTeamPage() {
  const session = await requireSession();
  if (!canSeeAcademyReport(session)) redirect("/dashboard/academy");
  const tracks = openTracks();
  const { people, hasCert } = await withTenant(session.tenantId, (tx) => loadTeamProgress(tx, session.tenantId));

  return (
    <div className="max-w-6xl space-y-5">
      <PageHeaderCard breadcrumb={[{ label: "AINA Academy", href: "/dashboard/academy" }, { label: "Team progress" }]} title="Team progress" />

      {people.length === 0 ? (
        <EmptyState title="No team members yet" description="Invite your team in Settings → Team & roles." />
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="text-left">Person</th>
                {tracks.map((t) => (
                  <th key={t.key} className="text-left">{t.title.split(":")[0]}</th>
                ))}
                <th className="text-left">Last active</th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.userId}>
                  <td>
                    <div className="font-medium">{p.name}</div>
                    <div className="text-xs text-muted-foreground">{primaryRoleLabel(p.roles)}</div>
                  </td>
                  {tracks.map((t) => {
                    const passed = t.lessons.filter((l) => p.passed.has(lessonKey(t, l))).length;
                    const cert = hasCert(p.userId, t.key);
                    return (
                      <td key={t.key} className="tabular-nums">
                        <span className={cert ? "font-medium text-emerald-600" : passed ? "" : isForRoles(t, p.roles) ? "text-muted-foreground" : "text-muted-foreground/60"}>
                          {passed}/{t.lessons.length}
                        </span>
                        {cert && <Award className="ml-1 inline size-3.5 text-amber-500" aria-label="Certificate earned" />}
                      </td>
                    );
                  })}
                  <td className="text-muted-foreground">{p.lastActive ? formatDate(p.lastActive) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
