import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { ChevronLeft } from "lucide-react";
import { withTenant } from "@/db/client";
import { masterValues } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { MASTER_SEEDS } from "@/lib/masters/seeds";
import { MasterValuesEditor } from "@/components/masters/MasterValuesEditor";
import { RELATIONSHIP_MASTER, relationshipMasterValues } from "@/lib/families/relationship-master";
import { CategoryRulesCard } from "@/components/masters/CategoryRulesCard";
import { loadCategoryRule, previewCategoryRule } from "@/lib/investors/category-rules-server";
import { can } from "@/lib/auth/rbac";

const MASTER_TITLES: Record<string, string> = {
  lead_source: "Lead Sources",
  campaign_type: "Campaign Types",
  service_request_type: "Service Request Types",
  task_priority: "Task Priority Levels",
  client_category: "Client Categories",
  goal_type: "Goal Types",
  risk_profile_level: "Risk Profile Levels",
  ddq_checklist_item: "DDQ Checklist Items",
  document_type: "Document Types",
  user_role: "User Roles",
  interest_product: "Interest Products",
  occupation: "Occupations",
  income_range: "Income Ranges",
  meeting_type: "Meeting Types",
  relationship: "Family Relationships",
  business_product_type: "Business Product Types",
  business_platform: "Business Platforms",
  business_associate: "Associate Names",
};

export const dynamic = "force-dynamic";

export default async function MasterTypePage({ params }: { params: Promise<{ type: string }> }) {
  const { type } = await params;
  const title = MASTER_TITLES[type];
  if (!title) notFound();

  const session = await requireSession();
  const rows = await withTenant(session.tenantId, async (tx) => {
    // The same list the Families module's Relationship dropdowns read.
    if (type === RELATIONSHIP_MASTER) return relationshipMasterValues(tx, session.tenantId);
    return tx
      .select()
      .from(masterValues)
      .where(eq(masterValues.masterType, type as any))
      .orderBy(asc(masterValues.sortOrder), asc(masterValues.label));
  });
  // Client categories can be set automatically from family AUM / SIP book.
  const categoryRule =
    type === "client_category"
      ? await withTenant(session.tenantId, async (tx) => {
          const rule = await loadCategoryRule(tx, session.tenantId);
          return { rule, preview: await previewCategoryRule(tx, session.tenantId, rule) };
        })
      : null;

  return (
    <div className="space-y-4 max-w-4xl">
      <Link
        href="/dashboard/settings/masters"
        className="text-sm text-muted-foreground hover:underline flex items-center gap-1"
      >
        <ChevronLeft className="size-4" /> Back to masters
      </Link>

      <PageHeaderCard title={<>{title}</>} subtitle={<>{rows.length} values · {rows.filter((r) => r.isSystemDefault).length} system defaults</>} />

      {categoryRule && (
        <CategoryRulesCard
          rows={rows.map((r: any) => ({ key: r.key, label: r.label, isActive: r.isActive, sortOrder: r.sortOrder }))}
          initialRule={categoryRule.rule}
          initialPreview={categoryRule.preview}
          canEdit={can(session.roles, "settings.masters", session.permissions)}
        />
      )}

      <MasterValuesEditor masterType={type} initialValues={JSON.parse(JSON.stringify(rows))} />
    </div>
  );
}
