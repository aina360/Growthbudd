/**
 * Zoho CRM import — clients (Contacts export) then meetings (Meetings export).
 * Only for a firm with the "Zoho CRM import" flag; anyone else gets a 404.
 * Logic: lib/imports/zoho/*.
 */
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { mayImportZoho, zohoImportEnabled } from "@/lib/imports/zoho/access";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ZohoImport } from "@/components/imports/zoho/ZohoImport";
import { ZohoAttachments } from "@/components/imports/zoho/ZohoAttachments";
import { Ff33ZohoImport } from "@/components/imports/zoho/Ff33ZohoImport";
import { ff33Enabled } from "@/lib/imports/zoho/ff33/access";

export const dynamic = "force-dynamic";

export default async function ZohoImportPage() {
  const session = await requireSession();
  if (!(await zohoImportEnabled(session.tenantId, session.roles))) notFound();
  // FinFreedom33: the API move replaces the file import (owner only).
  const api = (await ff33Enabled(session.tenantId, session.roles)) && session.roles.includes("owner");
  return (
    <div className="space-y-4 max-w-5xl">
      <PageHeaderCard
        title="Import from Zoho CRM"
        breadcrumb={[{ label: "Clients", href: "/dashboard/investors" }, { label: "Import", href: "/dashboard/investors/import" }, { label: "From Zoho CRM" }]}
      />
      {api && <Ff33ZohoImport />}
      {!api && <ZohoImport mayContacts={mayImportZoho(session, "contacts")} mayMeetings={mayImportZoho(session, "meetings")} />}
      {mayImportZoho(session, "contacts") && <ZohoAttachments />}
    </div>
  );
}
