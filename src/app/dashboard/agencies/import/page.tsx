import { redirect } from "next/navigation";
import { SheetImport } from "@/components/imports/SheetImport";
import { canManageAgencies } from "@/lib/agencies/access";
import { requireSession } from "@/lib/auth/session";
import { allowedText } from "@/lib/imports/sheet/spec";
import { agenciesSpec } from "@/lib/imports/sheet/specs/agencies";

export const dynamic = "force-dynamic";

/** Import agencies from Excel or CSV. The API refuses anyone who may not add one; this page sends them back. */
export default async function ImportAgenciesPage() {
  const session = await requireSession();
  if (!canManageAgencies(session)) redirect("/dashboard/agencies");
  return (
    <SheetImport
      label="Agencies"
      singular="agency"
      plural="agencies"
      backHref="/dashboard/agencies"
      importUrl="/api/agencies/import"
      sampleUrl="/api/agencies/import/sample"
      sampleCsvUrl="/api/agencies/import/sample?format=csv"
      maxRows={agenciesSpec.maxRows}
      columns={agenciesSpec.columns.map((c) => ({ header: c.required ? `${c.header} *` : c.header, required: !!c.required, help: c.help, allowed: allowedText(c) }))}
      notes={agenciesSpec.notes}
    />
  );
}
