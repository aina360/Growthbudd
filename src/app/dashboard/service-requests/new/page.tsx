import { Suspense } from "react";
import { requireSession } from "@/lib/auth/session";
import { NewServiceRequestForm } from "@/components/service-requests/NewServiceRequestForm";
import { serviceRequestForFamilyEnabled } from "@/lib/service-requests/for-family";

export const dynamic = "force-dynamic";

export default async function NewServiceRequestPage() {
  const session = await requireSession();
  // Ahpal: the request is raised for a family (whole, or chosen people).
  const familyMode = await serviceRequestForFamilyEnabled(session);
  return (
    <Suspense>
      <NewServiceRequestForm familyMode={familyMode} />
    </Suspense>
  );
}
