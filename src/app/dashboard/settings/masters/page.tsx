import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { requireSession } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { ENTRY_ASSOCIATE_FLAG } from "@/lib/business/entry-options";
import Link from "next/link";
import { Database } from "lucide-react";

const MASTER_TYPES = [
  { type: "lead_source", label: "Lead Sources", desc: "Where leads come from — referral, website, ads, etc." },
  { type: "campaign_type", label: "Campaign Types", desc: "Campaign categories used in marketing module." },
  { type: "service_request_type", label: "Service Request Types", desc: "The kinds of request a client can raise." },
  { type: "task_priority", label: "Task Priority Levels", desc: "Low / Normal / High / Urgent." },
  { type: "client_category", label: "Client Categories", desc: "Category A / B / C / D on a client — rename, add or remove them." },
  { type: "goal_type", label: "Goal Types", desc: "Retirement, Child Education, House, etc." },
  { type: "risk_profile_level", label: "Risk Profile Levels", desc: "Conservative → Very Aggressive." },
  { type: "ddq_checklist_item", label: "DDQ Checklist Items", desc: "Items scored in DDQ readiness." },
  { type: "document_type", label: "Document Types", desc: "Categories used across vault + uploads." },
  { type: "user_role", label: "User Roles", desc: "Roles assignable to team members." },
  { type: "interest_product", label: "Interest Products", desc: "Products leads may be interested in." },
  { type: "occupation", label: "Occupations", desc: "Investor occupation options." },
  { type: "income_range", label: "Income Ranges", desc: "Used in client profiling + segmentation." },
  { type: "meeting_type", label: "Meeting Types", desc: "Portfolio review / Goal review / etc." },
  { type: "relationship", label: "Family Relationships", desc: "Used in family mapping module." },
  { type: "business_product_type", label: "Business Product Types", desc: "The Product type list on a business entry." },
  { type: "business_platform", label: "Business Platforms", desc: "The Platform list on a business entry." },
  { type: "business_associate", label: "Associate Names", desc: "The Associate Name list on a business entry.", flag: ENTRY_ASSOCIATE_FLAG },
];

export const dynamic = "force-dynamic";

export default async function MastersPage() {
  const session = await requireSession();
  const flags = (await loadTenantLicense(session.tenantId, session.roles)).featureFlags ?? {};
  // A list behind a firm switch shows only where the switch is on.
  const types = MASTER_TYPES.filter((m) => !("flag" in m) || flags[m.flag as string] === true);
  return (
    <div className="space-y-6 max-w-5xl">
      <PageHeaderCard title={<>Master settings</>} />

      <div className="grid grid-cols-2 gap-3">
        {types.map((m) => (
          <Link
            key={m.type}
            href={`/dashboard/settings/masters/${m.type}`}
            className="border rounded-lg p-4 bg-card hover:bg-accent/40 transition-colors"
          >
            <div className="flex items-start gap-3">
              <Database className="size-4 mt-0.5 text-muted-foreground" />
              <div className="flex-1">
                <div className="font-medium">{m.label}</div>
                <div className="text-xs text-muted-foreground mt-1">{m.desc}</div>
              </div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
