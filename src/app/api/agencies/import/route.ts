/**
 * POST /api/agencies/import?mode=check|import — bulk import from Excel or CSV
 * (lib/imports/sheet). check saves nothing; import saves the rows that passed.
 */
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { importResponse } from "@/lib/imports/sheet/http";
import { agenciesImport } from "@/lib/imports/sheet/agencies";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    return await importResponse(req, session, agenciesImport);
  } catch (err) {
    return handleApiError(err);
  }
}
