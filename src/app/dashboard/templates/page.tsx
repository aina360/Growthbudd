import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ExportButton } from "@/components/export/ExportButton";
import Link from "next/link";
import { and, desc, eq, sql } from "drizzle-orm";
import { Plus, MessageSquare, Mail, MessageCircle, LayoutGrid, Search, FileText, Star, UserRound, Folder, Inbox } from "lucide-react";
import { withTenant } from "@/db/client";
import { templateFavourites, templates, templateVersions } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { formatRelative } from "@/lib/utils";
import { RowActions } from "@/components/common/RowActions";
import { EmptyState } from "@/components/common/EmptyState";
import { FetchWhatsappTemplatesButton } from "@/components/templates/FetchWhatsappTemplatesButton";
import { FavouriteStar, TemplatePreviewButton } from "@/components/templates/TemplateListTools";
import { AdvancedFilterButton } from "@/components/filter/AdvancedFilterButton";
import { ADVANCED_FILTER_PARAM, decodeAdvancedFilter } from "@/lib/filter/url-ast";
import { astExistsCondition } from "@/lib/filter/embed";
import { loadAdvancedFilterOptions } from "@/lib/filter/options";

export const dynamic = "force-dynamic";

const channelMeta: Record<string, { label: string; icon: any; tint: string }> = {
  whatsapp: { label: "WhatsApp", icon: MessageCircle, tint: "bg-emerald-50 text-emerald-600" },
  email: { label: "Email", icon: Mail, tint: "bg-blue-50 text-blue-600" },
  sms: { label: "SMS", icon: MessageSquare, tint: "bg-violet-50 text-violet-600" },
  inapp: { label: "In-app", icon: MessageSquare, tint: "bg-secondary text-muted-foreground" },
};

const statusColors: Record<string, string> = {
  approved: "bg-emerald-50 text-emerald-700 border-emerald-200",
  pending_approval: "bg-amber-50 text-amber-700 border-amber-200",
  rejected: "bg-rose-50 text-rose-700 border-rose-200",
  draft: "bg-secondary text-muted-foreground border-border",
  paused: "bg-secondary text-muted-foreground border-border",
  archived: "bg-zinc-50 text-zinc-600 border-zinc-200",
};

const CATEGORY_LABEL: Record<string, string> = {
  transactional: "Transactional",
  utility: "Service",
  marketing: "Marketing",
  authentication: "Authentication",
};

const CHANNEL_TABS = [
  { key: "", label: "All", icon: LayoutGrid },
  { key: "email", label: "Email", icon: Mail },
  { key: "whatsapp", label: "WhatsApp", icon: MessageCircle },
  { key: "sms", label: "SMS", icon: MessageSquare },
];

const STATUS_TABS = [
  { key: "", label: "All status" },
  { key: "draft", label: "Draft" },
  { key: "pending_approval", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
];

const AUDIENCES = [
  { key: "client", label: "Clients" },
  { key: "lead", label: "Leads" },
  { key: "team", label: "Your team" },
];

/** "Unfiled" in the folder filter. */
const NO_FOLDER = "-";

type Params = { channel?: string; status?: string; q?: string; af?: string; view?: string; folder?: string; for?: string };

export default async function TemplatesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const activeChannel = sp.channel ?? "";
  const activeStatus = sp.status ?? "";
  const view = sp.view === "fav" || sp.view === "mine" ? sp.view : "";
  const activeFolder = sp.folder ?? "";
  const activeFor = AUDIENCES.some((a) => a.key === sp.for) ? (sp.for as string) : "";
  const q = (sp.q ?? "").trim();
  const session = await requireSession();
  const canEdit = can(session.roles, "template.edit", session.permissions);

  const af = sp[ADVANCED_FILTER_PARAM] ?? "";
  const advancedFilter = decodeAdvancedFilter(af);

  const { all, favs, stats, advancedOptions } = await withTenant(session.tenantId, async (tx) => ({
    all: await tx
      .select({
        tpl: templates,
        score: templateVersions.complianceScore,
        // Who made it: the author of its first version.
        createdBy: sql<string | null>`(SELECT v1.created_by_user_id FROM template_versions v1 WHERE v1.template_id = ${templates.id} ORDER BY v1.version_number ASC LIMIT 1)`,
      })
      .from(templates)
      .leftJoin(templateVersions, eq(templateVersions.id, templates.currentVersionId))
      .where(and(
        eq(templates.tenantId, session.tenantId),
        advancedFilter ? astExistsCondition(advancedFilter, "template", templates.id) : undefined,
      ))
      .orderBy(desc(templates.updatedAt)),
    favs: await tx
      .select({ id: templateFavourites.templateId })
      .from(templateFavourites)
      .where(and(eq(templateFavourites.tenantId, session.tenantId), eq(templateFavourites.userId, session.userId))),
    // What each template did in the last 30 days, over every version of it.
    stats: (await tx.execute(sql`
      SELECT tv.template_id AS id,
             count(*) FILTER (WHERE c.sent_at IS NOT NULL OR c.status IN ('sent', 'delivered', 'read', 'replied', 'bounced'))::int AS sent,
             count(*) FILTER (WHERE c.read_at IS NOT NULL)::int AS opened,
             count(*) FILTER (WHERE c.clicked_at IS NOT NULL)::int AS clicked
      FROM communications c
      JOIN template_versions tv ON tv.id = c.template_version_id
      WHERE c.tenant_id = ${session.tenantId}::uuid
        AND c.direction = 'outbound'
        AND c.created_at >= now() - interval '30 days'
      GROUP BY tv.template_id
    `)) as unknown as Array<{ id: string; sent: number; opened: number; clicked: number }>,
    advancedOptions: await loadAdvancedFilterOptions(
      tx, "template", "templates", sql`templates.tenant_id = ${session.tenantId}::uuid`,
    ),
  }));

  const favSet = new Set(favs.map((f) => f.id));
  const statRows = Array.isArray(stats) ? stats : ((stats as any)?.rows ?? []);
  const statBy = new Map<string, { sent: number; opened: number; clicked: number }>(
    statRows.map((s: any) => [s.id, { sent: Number(s.sent), opened: Number(s.opened), clicked: Number(s.clicked) }])
  );
  const hasStats = statBy.size > 0;

  // The side rail's counts are over the whole library, so they never jump as you filter.
  const folderCounts = new Map<string, number>();
  for (const r of all) if (r.tpl.folder) folderCounts.set(r.tpl.folder, (folderCounts.get(r.tpl.folder) ?? 0) + 1);
  const folders = [...folderCounts.keys()].sort((a, b) => a.localeCompare(b));
  const unfiled = all.filter((r) => !r.tpl.folder).length;
  const mineCount = all.filter((r) => r.createdBy === session.userId).length;
  const audienceCount = (k: string) => all.filter((r) => r.tpl.audience === k).length;

  // Counts on the status chips (which filter), instead of a separate row of tiles (which did not).
  const STATUS_COUNTS: Record<string, number> = {
    "": all.length,
    draft: all.filter((r) => r.tpl.status === "draft").length,
    pending_approval: all.filter((r) => r.tpl.status === "pending_approval").length,
    approved: all.filter((r) => r.tpl.status === "approved").length,
    rejected: all.filter((r) => r.tpl.status === "rejected").length,
  };
  // Compliance scored 0/"—" on every template, so the column was width spent on
  // nothing. It returns the moment one version carries a score.
  const hasCompliance = all.some((r) => Number(r.score ?? 0) > 0);

  const channelCount = (key: string) => (key ? all.filter((r) => r.tpl.channel === key).length : all.length);

  // Filters run in memory: templates are low-cardinality per firm.
  const ql = q.toLowerCase();
  const rows = all
    .filter((r) => {
      if (activeChannel && r.tpl.channel !== activeChannel) return false;
      if (activeStatus && r.tpl.status !== activeStatus) return false;
      if (view === "fav" && !favSet.has(r.tpl.id)) return false;
      if (view === "mine" && r.createdBy !== session.userId) return false;
      if (activeFolder === NO_FOLDER ? !!r.tpl.folder : activeFolder && r.tpl.folder !== activeFolder) return false;
      if (activeFor && r.tpl.audience !== activeFor) return false;
      if (ql && !`${r.tpl.name} ${r.tpl.description ?? ""} ${r.tpl.key}`.toLowerCase().includes(ql)) return false;
      return true;
    })
    // Favourites first, then the most recently changed.
    .sort((a, b) => Number(favSet.has(b.tpl.id)) - Number(favSet.has(a.tpl.id)));

  const hrefFor = (next: Partial<Params>) => {
    const p = new URLSearchParams();
    const merged: Params = {
      channel: activeChannel,
      status: activeStatus,
      q,
      view,
      folder: activeFolder,
      for: activeFor,
      ...next,
    };
    for (const k of ["channel", "status", "view", "folder", "for", "q"] as const) if (merged[k]) p.set(k, merged[k] as string);
    if (af) p.set(ADVANCED_FILTER_PARAM, af);
    const s = p.toString();
    return `/dashboard/templates${s ? `?${s}` : ""}`;
  };
  // The rail picks ONE place to look: a view, an audience or a folder.
  const railHref = (next: Partial<Params>) => hrefFor({ view: "", folder: "", for: "", ...next });
  const railActive = (v: string, f: string, a: string) => view === v && activeFolder === f && activeFor === a;

  const filtered = !!(activeChannel || activeStatus || view || activeFolder || activeFor || q || advancedFilter);
  const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "—");

  return (
    <div className="max-w-7xl space-y-6">
      <PageHeaderCard
        title={<><FileText className="size-6 text-muted-foreground" /> Message Templates</>}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportButton module="templates" />
            <FetchWhatsappTemplatesButton />
            <Link href="/dashboard/templates/new" className="btn-primary">
              <Plus className="size-4" /> New template
            </Link>
          </div>
        }
      />

      <div className="flex flex-col gap-5 lg:flex-row">
        {/* Where to look — Zoho's folder rail. A row of chips on a phone. */}
        <nav aria-label="Template views" className="lg:w-52 lg:shrink-0">
          <div className="dash-seg max-w-full lg:hidden">
            <Link href={railHref({})} aria-current={railActive("", "", "") ? "page" : undefined}>All</Link>
            <Link href={railHref({ view: "fav" })} aria-current={view === "fav" ? "page" : undefined}>Favourites</Link>
            <Link href={railHref({ view: "mine" })} aria-current={view === "mine" ? "page" : undefined}>Mine</Link>
            {folders.map((f) => (
              <Link key={f} href={railHref({ folder: f })} aria-current={activeFolder === f ? "page" : undefined}>{f}</Link>
            ))}
          </div>
          <div className="hidden space-y-5 lg:block">
            <RailGroup>
              <RailLink href={railHref({})} active={railActive("", "", "")} icon={Inbox} label="All templates" count={all.length} />
              <RailLink href={railHref({ view: "fav" })} active={view === "fav"} icon={Star} label="Favourites" count={favSet.size} />
              <RailLink href={railHref({ view: "mine" })} active={view === "mine"} icon={UserRound} label="Created by me" count={mineCount} />
            </RailGroup>
            <RailGroup title="Written for">
              {AUDIENCES.map((a) => (
                <RailLink key={a.key} href={railHref({ for: a.key })} active={activeFor === a.key} label={a.label} count={audienceCount(a.key)} />
              ))}
            </RailGroup>
            {folders.length > 0 && (
              <RailGroup title="Folders">
                {folders.map((f) => (
                  <RailLink key={f} href={railHref({ folder: f })} active={activeFolder === f} icon={Folder} label={f} count={folderCounts.get(f) ?? 0} />
                ))}
                <RailLink href={railHref({ folder: NO_FOLDER })} active={activeFolder === NO_FOLDER} icon={Folder} label="Unfiled" count={unfiled} muted />
              </RailGroup>
            )}
          </div>
        </nav>

        <div className="card-surface min-w-0 flex-1 overflow-hidden">
          {/* Toolbar: channel tabs + search + status */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-3 py-2.5">
            <div className="inline-flex gap-0.5 rounded-lg border border-border bg-secondary/40 p-0.5">
              {CHANNEL_TABS.map((c) => {
                const active = activeChannel === c.key;
                const Icon = c.icon;
                return (
                  <Link
                    key={c.key || "all"}
                    href={hrefFor({ channel: c.key })}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                  >
                    <Icon className="size-3.5" />
                    {c.label}
                    <span className={`rounded-full px-1.5 text-2xs font-semibold tabular-nums ${active ? "bg-brand-cyan-light text-brand-cyan-deep" : "bg-secondary text-muted-foreground"}`}>
                      {channelCount(c.key)}
                    </span>
                  </Link>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <form action="/dashboard/templates" method="GET" className="relative">
                {activeChannel && <input type="hidden" name="channel" value={activeChannel} />}
                {activeStatus && <input type="hidden" name="status" value={activeStatus} />}
                {view && <input type="hidden" name="view" value={view} />}
                {activeFolder && <input type="hidden" name="folder" value={activeFolder} />}
                {activeFor && <input type="hidden" name="for" value={activeFor} />}
                {af && <input type="hidden" name={ADVANCED_FILTER_PARAM} value={af} />}
                <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  name="q"
                  defaultValue={q}
                  aria-label="Search templates"
                  placeholder="Search templates…"
                  className="h-8 w-52 rounded-lg border border-border bg-card pl-8 pr-2 text-xs"
                />
              </form>

              <AdvancedFilterButton subject="template" fieldOptions={advancedOptions} />

              <div className="inline-flex flex-wrap items-center gap-1">
                {STATUS_TABS.map((s) => {
                  const active = activeStatus === s.key;
                  return (
                    <Link
                      key={s.key || "all"}
                      href={hrefFor({ status: s.key })}
                      className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors ${active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:bg-accent"}`}
                    >
                      {s.label}
                      <span className={`ml-1.5 tabular-nums ${active ? "opacity-80" : "text-muted-foreground/70"}`}>{STATUS_COUNTS[s.key] ?? 0}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>

          {rows.length === 0 ? (
            all.length === 0 && !advancedFilter ? (
              <div className="p-6">
                <EmptyState
                  icon={FileText}
                  title="No templates yet — let's create the first"
                  description="Reusable email, WhatsApp and SMS messages that fill in each client's details. Each one is compliance-checked before approval."
                  primary={{ href: "/dashboard/templates/new", label: "+ New template" }}
                />
              </div>
            ) : (
              <div className="p-12 text-center text-sm text-muted-foreground">
                {view === "fav" && !filtered ? "Star a template to keep it here." : "No templates match."}{" "}
                {filtered && (
                  <Link href="/dashboard/templates" className="text-brand-cyan-deep hover:underline">
                    Clear filters
                  </Link>
                )}
              </div>
            )
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b text-xs text-muted-foreground">
                  <tr>
                    <th className="relative w-10 py-2 pl-3"><span className="sr-only">Favourite</span></th>
                    <th className="py-2 pr-3 text-left font-medium">Name</th>
                    <th className="py-2 pr-3 text-left font-medium">Type</th>
                    <th className="py-2 pr-3 text-left font-medium">Status</th>
                    {hasStats && <th className="py-2 pr-3 text-right font-medium" title="Last 30 days">Sent · 30 days</th>}
                    {hasCompliance && <th className="py-2 pr-3 text-left font-medium">Compliance</th>}
                    <th className="py-2 pr-3 text-left font-medium">Updated</th>
                    <th className="relative py-2 pr-3"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ tpl, score }) => {
                    const cm = channelMeta[tpl.channel] ?? channelMeta.inapp;
                    const Icon = cm.icon;
                    const st = statBy.get(tpl.id);
                    return (
                      <tr key={tpl.id} className="border-b transition-colors last:border-0 hover:bg-secondary/40">
                        <td className="py-3 pl-3">
                          <FavouriteStar id={tpl.id} on={favSet.has(tpl.id)} name={tpl.name} />
                        </td>
                        {/* Takes the spare width; a long description is cut, never widens the table. */}
                        <td className="w-full max-w-0 py-3 pr-3" style={{ minWidth: "16rem" }}>
                          <div className="flex items-center gap-3">
                            <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${cm.tint}`} title={cm.label}>
                              <Icon className="size-4" />
                            </span>
                            <div className="min-w-0">
                              <Link href={`/dashboard/templates/${tpl.id}`} className="block truncate font-medium hover:underline">
                                {tpl.name}
                              </Link>
                              <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                                {tpl.folder && (
                                  <span className="inline-flex shrink-0 items-center gap-1 rounded bg-secondary px-1.5 py-0.5">
                                    <Folder className="size-3" /> {tpl.folder}
                                  </span>
                                )}
                                {tpl.description && <span className="truncate">{tpl.description}</span>}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 pr-3 text-xs text-muted-foreground">{CATEGORY_LABEL[tpl.category] ?? tpl.category}</td>
                        <td className="py-3 pr-3">
                          <span className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-xs capitalize ${statusColors[tpl.status] ?? ""}`}>
                            {tpl.status.replace(/_/g, " ")}
                          </span>
                        </td>
                        {hasStats && (
                          <td className="py-3 pr-3 text-right">
                            {st?.sent ? (
                              <>
                                <div className="tabular-nums">{st.sent.toLocaleString("en-IN")}</div>
                                {tpl.channel === "email" && (
                                  <div className="whitespace-nowrap text-xs text-muted-foreground">
                                    {pct(st.opened, st.sent)} opened · {pct(st.clicked, st.sent)} clicked
                                  </div>
                                )}
                              </>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                        )}
                        {hasCompliance && (
                          <td className="py-3 pr-3">
                            <ScoreBar score={Number(score ?? 0)} />
                          </td>
                        )}
                        <td className="whitespace-nowrap py-3 pr-3 text-xs text-muted-foreground">
                          {tpl.updatedAt ? formatRelative(tpl.updatedAt) : "—"}
                        </td>
                        <td className="py-3 pr-3">
                          <div className="flex items-center justify-end gap-0.5">
                            <TemplatePreviewButton id={tpl.id} name={tpl.name} canEdit={canEdit} folders={folders} />
                            <RowActions
                              editHref={canEdit ? `/dashboard/templates/${tpl.id}/edit` : undefined}
                              deleteUrl={canEdit ? `/api/templates/${tpl.id}` : undefined}
                              itemLabel="template"
                              itemName={tpl.name}
                              verb="Archive"
                              items={[
                                { label: "Details & versions", href: `/dashboard/templates/${tpl.id}` },
                                ...(canEdit && tpl.channel === "email" ? [{ label: "Duplicate", href: `/dashboard/templates/new?from=${tpl.id}` }] : []),
                              ]}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function RailGroup({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-0.5">
      {title && <div className="px-2.5 pb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</div>}
      <ul className="space-y-0.5">{children}</ul>
    </div>
  );
}

function RailLink({
  href,
  active,
  icon: Icon,
  label,
  count,
  muted,
}: {
  href: string;
  active: boolean;
  icon?: any;
  label: string;
  count: number;
  muted?: boolean;
}) {
  return (
    <li>
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className={`flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors ${active ? "bg-primary/10 font-medium text-primary" : `${muted ? "text-muted-foreground" : "text-foreground"} hover:bg-secondary`}`}
      >
        {Icon && <Icon className="size-4 shrink-0" />}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className={`text-xs tabular-nums ${count ? "text-muted-foreground" : "text-muted-foreground/50"}`}>{count}</span>
      </Link>
    </li>
  );
}

function ScoreBar({ score }: { score: number }) {
  if (!score) return <span className="text-xs text-muted-foreground">—</span>;
  const color = score >= 90 ? "bg-emerald-500" : score >= 70 ? "bg-amber-500" : "bg-rose-500";
  return (
    <div className="flex max-w-[120px] items-center gap-2">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
        <div className={`h-full ${color}`} style={{ width: `${Math.min(100, score)}%` }} />
      </div>
      <span className="text-xs tabular-nums text-muted-foreground">{score}</span>
    </div>
  );
}
