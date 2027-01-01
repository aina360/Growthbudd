import Link from "next/link";
import { Lock } from "lucide-react";
import { buttonClass } from "@/components/ui/button-class";

/** Shown in place of a page this person's access does not include. */
export function NoAccessNotice() {
  return (
    <div className="card-surface mx-auto mt-12 max-w-lg p-10 text-center">
      <Lock className="mx-auto size-8 text-muted-foreground" aria-hidden />
      <h1 className="mt-4 text-xl font-semibold">Not included in your access</h1>
      <p className="mt-2 text-sm text-muted-foreground">Ask your Owner / Admin if you need this page.</p>
      <Link href="/dashboard" className={buttonClass("primary", "md", "mt-6 inline-flex")}>Back to dashboard</Link>
    </div>
  );
}
