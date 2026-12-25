/** "Company · Raj Shah (HDFC Mutual Fund)" on a task or a meeting — links to the person. */

import Link from "next/link";
import { Building2 } from "lucide-react";
import type { LinkedPerson } from "@/lib/company-master/link";

export function PersonChip({ person }: { person: LinkedPerson }) {
  return (
    <Link
      href={`/dashboard/companies/people/${person.id}`}
      className="inline-flex items-center gap-2 rounded-full border border-border bg-secondary/60 px-3 py-1 text-sm font-semibold hover:bg-secondary"
    >
      <Building2 className="size-4 text-muted-foreground" aria-hidden />
      <span className="text-xs font-medium text-muted-foreground">Company employee</span>
      {person.name} ({person.companyName})
    </Link>
  );
}
