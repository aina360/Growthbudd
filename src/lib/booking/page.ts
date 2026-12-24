/**
 * A team member's booking page (/book/<token>): their own settings, the link,
 * and what the public side may know about it.
 *
 * The public side sees the firm's branding, the person's name and the times
 * they are free — never what fills the rest of their calendar, and never
 * whether the visitor is a client.
 */

import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { withSystem, type Tx } from "@/db/client";
import { bookingPages, tenants, users, type BookingPage } from "@/db/schema";
import type { SessionUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { loadTenantLicense } from "@/lib/auth/license";
import { withSharedClientBook } from "@/lib/auth/shared-book";
import { DEFAULT_BOOKING_SETTINGS, type BookingSettings } from "./settings";

/** 18 random bytes → 24 URL-safe characters. */
export function newBookingToken(): string {
  return randomBytes(18).toString("base64url");
}

const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** A booking page books meetings, so it needs what booking one in the CRM needs. */
export const BOOKING_CAPS = ["review_meeting.manage.all", "review_meeting.manage.assigned"] as const;

export function canHaveBookingPage(session: Pick<SessionUser, "roles" | "permissions">): boolean {
  return BOOKING_CAPS.some((c) => can(session.roles, c, session.permissions));
}

/** The person's own page, as the settings card shows it. No token until it is first saved. */
export type MyBookingPage = BookingSettings & { isActive: boolean; token: string | null };

export function toMyBookingPage(row: BookingPage | undefined): MyBookingPage {
  if (!row) return { ...DEFAULT_BOOKING_SETTINGS, isActive: false, token: null };
  return {
    isActive: row.isActive,
    token: row.token,
    title: row.title,
    durationMinutes: row.durationMinutes,
    weeklyHours: row.weeklyHours,
    bufferMinutes: row.bufferMinutes,
    minNoticeHours: row.minNoticeHours,
    maxDaysAhead: row.maxDaysAhead,
    mode: row.mode,
    location: row.location,
  };
}

export async function loadMyBookingPage(tx: Tx, tenantId: string, userId: string): Promise<MyBookingPage> {
  const [row] = await tx
    .select()
    .from(bookingPages)
    .where(and(eq(bookingPages.tenantId, tenantId), eq(bookingPages.userId, userId)))
    .limit(1);
  return toMyBookingPage(row);
}

export type PublicBookingPage = {
  /** The person whose page it is: what they may see decides who a booking links to. */
  owner: SessionUser;
  settings: BookingSettings;
  firm: { tenantId: string; name: string; logoUrl: string | null; primaryColor: string | null; arn: string | null };
};

/**
 * The page behind a link — or null when the link is unknown, replaced or
 * switched off, or its person has left, may no longer manage meetings, or the
 * firm's licence has lapsed. One answer for all of them: the visitor has
 * nothing to do with which. A system read, since the token is the only
 * credential.
 */
export async function resolveBookingPage(token: string): Promise<PublicBookingPage | null> {
  if (!TOKEN_RE.test(token)) return null;
  const row = await withSystem(async (tx) => {
    const [r] = await tx
      .select({
        page: bookingPages,
        userName: users.name,
        roles: users.roles,
        permissions: users.permissions,
        branchId: users.branchId,
        userStatus: users.status,
        userDeletedAt: users.deletedAt,
        firmName: tenants.displayName,
        logoUrl: tenants.logoUrl,
        primaryColor: tenants.primaryColor,
        arn: tenants.arn,
        firmDeletedAt: tenants.deletedAt,
      })
      .from(bookingPages)
      .innerJoin(users, and(eq(users.id, bookingPages.userId), eq(users.tenantId, bookingPages.tenantId)))
      .innerJoin(tenants, eq(tenants.id, bookingPages.tenantId))
      .where(eq(bookingPages.token, token))
      .limit(1);
    return r;
  });
  if (!row || !row.page.isActive || row.userStatus !== "active" || row.userDeletedAt || row.firmDeletedAt) return null;

  const tenantId = row.page.tenantId;
  const owner = await withSharedClientBook({
    tenantId,
    userId: row.page.userId,
    branchId: row.branchId ?? undefined,
    roles: [...(row.roles ?? [])],
    permissions: row.permissions ?? undefined,
    name: row.userName,
    email: "",
  });
  if (!canHaveBookingPage(owner)) return null;
  if ((await loadTenantLicense(tenantId, owner.roles)).isRestricted) return null;

  return {
    owner,
    settings: toMyBookingPage(row.page),
    firm: { tenantId, name: row.firmName, logoUrl: row.logoUrl, primaryColor: row.primaryColor, arn: row.arn },
  };
}
