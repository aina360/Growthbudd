"use client";

/**
 * "My booking link" on the Meetings page: copies the viewer's own link, or —
 * when their page is off — opens the setting that switches it on.
 */

import Link from "next/link";
import { Link2 } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/Button";
import { copyBookingLink } from "./link";

export function MyBookingLinkButton({ token }: { token: string | null }) {
  const icon = <Link2 className="size-3.5" aria-hidden />;
  if (!token) {
    return (
      <Link href="/dashboard/settings/profile#booking-link" className={buttonClass("secondary", "sm")}>
        {icon} My booking link
      </Link>
    );
  }
  return (
    <Button size="sm" icon={icon} onClick={() => void copyBookingLink(token)}>
      My booking link
    </Button>
  );
}
