/**
 * The `/api/me` payload + capability helpers. This is how the app gates UI the
 * same way the server enforces: tabs, drawer items, buttons, and fields all
 * check `can()` against the capability list the backend computed for this user.
 */

import { useQuery } from "@tanstack/react-query";
import { api } from "./client";

export interface License {
  status: "pending" | "trial" | "active" | "past_due" | "suspended" | "expired" | "cancelled" | "no_subscription";
  packageKey: string | null;
  enabledModules: string[];
  enabledFeatures: string[] | null;
  allowedNav: string[] | null;
  allowedFields: string[] | null;
  allowedDashboardWidgets: string[] | null;
  featureFlags: Record<string, any>;
  isRestricted: boolean;
  needsOnboarding: boolean;
  maxUsers: number;
  maxInvestors: number;
  trialEndsAt: string | null;
  licenseEndAt: string | null;
  nextRenewalAt: string | null;
}

export interface Me {
  user: {
    id: string;
    name: string;
    email: string;
    avatarUrl: string | null;
    roles: string[];
    roleLabel: string;
    branchId: string | null;
    tenantId: string;
    isPlatformAdmin: boolean;
  };
  roleLabels: Record<string, string>;
  capabilities: string[];
  license: License;
}

const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const strArrOrNull = (v: unknown): string[] | null => (Array.isArray(v) ? strArr(v) : null);
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/**
 * /api/me, in a shape every screen can read without guarding: `user`,
 * `capabilities` and `license` are always present, arrays are arrays. A
 * missing piece reads as "nothing granted / not restricted", never a crash.
 */
export function normalizeMe(raw: any): Me {
  const u = raw && typeof raw.user === "object" && raw.user ? raw.user : {};
  const l = raw && typeof raw.license === "object" && raw.license ? raw.license : {};
  return {
    ...(raw && typeof raw === "object" ? raw : {}),
    user: {
      ...u,
      id: str(u.id),
      name: str(u.name),
      email: str(u.email),
      avatarUrl: strOrNull(u.avatarUrl),
      roles: strArr(u.roles),
      roleLabel: str(u.roleLabel),
      branchId: strOrNull(u.branchId),
      tenantId: str(u.tenantId),
      isPlatformAdmin: u.isPlatformAdmin === true,
    },
    roleLabels: raw?.roleLabels && typeof raw.roleLabels === "object" ? raw.roleLabels : {},
    capabilities: strArr(raw?.capabilities),
    license: {
      ...l,
      status: str(l.status, "active") as License["status"],
      packageKey: strOrNull(l.packageKey),
      enabledModules: strArr(l.enabledModules),
      enabledFeatures: strArrOrNull(l.enabledFeatures),
      allowedNav: strArrOrNull(l.allowedNav),
      allowedFields: strArrOrNull(l.allowedFields),
      allowedDashboardWidgets: strArrOrNull(l.allowedDashboardWidgets),
      featureFlags: l.featureFlags && typeof l.featureFlags === "object" ? l.featureFlags : {},
      isRestricted: l.isRestricted === true,
      needsOnboarding: l.needsOnboarding === true,
      maxUsers: typeof l.maxUsers === "number" ? l.maxUsers : 0,
      maxInvestors: typeof l.maxInvestors === "number" ? l.maxInvestors : 0,
      trialEndsAt: strOrNull(l.trialEndsAt),
      licenseEndAt: strOrNull(l.licenseEndAt),
      nextRenewalAt: strOrNull(l.nextRenewalAt),
    },
  };
}

export async function fetchMe(): Promise<Me> {
  return normalizeMe(await api.get<Me>("/api/me"));
}

export const ME_KEY = ["me"] as const;

export function useMe() {
  // `select` also normalises a copy restored from disk by an older build.
  return useQuery({ queryKey: ME_KEY, queryFn: fetchMe, staleTime: 5 * 60_000, select: normalizeMe });
}

/** True if the user holds the capability. Pass the Me payload's `capabilities`. */
export function hasCap(capabilities: string[] | undefined, cap: string): boolean {
  return !!capabilities?.includes(cap);
}

/** True if the user holds ANY of the capabilities (for grouped nav visibility). */
export function hasAnyCap(capabilities: string[] | undefined, caps: string[]): boolean {
  if (!capabilities) return false;
  return caps.some((c) => capabilities.includes(c));
}

/** A field is allowed unless the tenant license explicitly restricts the set. */
export function isFieldAllowed(license: License | undefined, fqName: string): boolean {
  const allowed = license?.allowedFields;
  if (!allowed || allowed.length === 0) return true;
  return allowed.includes(fqName);
}
