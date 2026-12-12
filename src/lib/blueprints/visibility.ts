/**
 * Whether the Blueprint (client onboarding journey bar, Settings > Stages & journeys) is on for this
 * viewer. It is a Sidebar Access item (Aina Admin > firm > Sidebar Access, "Blueprints"), so the same
 * three gates as the menu apply: the platform kill-switch, the firm's grant, the user's own grant.
 * Hiding it only hides the screens: the journey engine, its gates and its tasks keep running.
 */
import { cache } from "react";
import { eq } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { users } from "@/db/schema";
import { navEnabledForUser } from "@/lib/nav/enabled-for-user";

export const BLUEPRINT_NAV_KEY = "/dashboard/settings/blueprints";

export const blueprintVisible = cache(
  async (session: { tenantId: string; userId: string; roles: string[] }): Promise<boolean> => {
    const userModules = await withTenant(session.tenantId, async (tx) => {
      const [u] = await tx.select({ m: users.enabledModules }).from(users).where(eq(users.id, session.userId)).limit(1);
      return (u?.m as string[] | null) ?? null;
    });
    return navEnabledForUser(session, userModules, BLUEPRINT_NAV_KEY);
  }
);
