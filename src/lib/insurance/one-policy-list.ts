/**
 * One Policies module (2026-12-31): a firm whose insurance team has its own
 * desk keeps every policy on one list, as its old insurance CRM did. The menu
 * has one "Policies" item, Life / General and Personal / Commercial Lines are
 * chips on the list (?segment=, ?line=), and the two halves' own addresses —
 * dashboards, old links, bookmarks — open that list already filtered.
 */

import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { INSURANCE_DESK_FLAG } from "@/lib/auth/insurance-desk";
import type { Segment } from "./segment";

/** On a half's own page: go to the one list when the firm has it, else carry on. */
export async function toOnePolicyList(segment: Segment, sp: Record<string, string | string[] | undefined>): Promise<void> {
  const session = await requireSession();
  const license = await loadTenantLicense(session.tenantId, session.roles);
  if (license.featureFlags?.[INSURANCE_DESK_FLAG] !== true) return;
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of [v].flat()) if (x) u.append(k, x);
  u.set("segment", segment);
  redirect(`/dashboard/insurance?${u}`);
}
