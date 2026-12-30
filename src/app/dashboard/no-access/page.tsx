import { NoAccessNotice } from "@/components/common/NoAccessNotice";

export const metadata = { title: "No access" };

/** Where the middleware sends a page this person's access does not include (lib/auth/money-access.ts). */
export default function NoAccessPage() {
  return <NoAccessNotice />;
}
