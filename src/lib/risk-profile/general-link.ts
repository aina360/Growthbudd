/**
 * The firm's GENERAL risk-profile link — /rp/<token>.
 *
 * One link per firm (tenants.risk_form_token, migration 0338) that can be sent
 * to any client. It is only a front door: the client types the PAN and the
 * mobile number the firm holds, and when BOTH belong to one live client they
 * are given that client's own single-use questionnaire (/r/<token>, the same
 * page, scoring, email-OTP and write-back as a link sent from the client's
 * record). So the answers land on the existing record: a first profile for a
 * client who has none, a re-profile (new version, the old response kept as
 * history) for one who does.
 *
 * Rules worth knowing before changing this:
 *   - The public side sees only the firm's display branding. Nothing about the
 *     firm's clients is returned except what the person just proved they know.
 *   - PAN AND mobile must match the same client. A PAN alone is not a secret.
 *     Wrong guesses are counted per PAN and per address (`MISS_LIMITS`), and a
 *     blocked caller gets the same "try again later" whatever they typed.
 *   - A minor's profile is the guardian's, so a minor is never profiled here.
 *   - The questionnaire's own email-OTP (the template's default) still applies
 *     before anything is saved; this step never writes a profile.
 */

import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { withSystem, withTenant, type Tx } from "@/db/client";
import { tenants } from "@/db/schema";
import { createShareToken } from "@/lib/share-tokens";
import { isMinorClient } from "@/lib/investors/type-rules";
import { businessRecordSql } from "@/lib/investors/business-record";
import { recordAudit } from "@/lib/audit";

/** 18 random bytes → 24 URL-safe characters. */
export function newRiskFormToken(): string {
  return randomBytes(18).toString("base64url");
}

const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** How long the client has to finish once their own questionnaire is made. */
export const GENERAL_LINK_TOKEN_DAYS = 1;

export type PublicRiskForm = {
  tenantId: string;
  firmName: string;
  logoUrl: string | null;
  primaryColor: string | null;
  arn: string | null;
  enabled: boolean;
};

/** The link's firm, or null. A system read: the caller is the public internet. */
export async function resolveRiskForm(token: string): Promise<PublicRiskForm | null> {
  if (!TOKEN_RE.test(token)) return null;
  return withSystem(async (tx) => {
    const [t] = await tx
      .select({
        id: tenants.id,
        displayName: tenants.displayName,
        logoUrl: tenants.logoUrl,
        primaryColor: tenants.primaryColor,
        arn: tenants.arn,
        enabled: tenants.riskFormEnabled,
        deletedAt: tenants.deletedAt,
      })
      .from(tenants)
      .where(eq(tenants.riskFormToken, token))
      .limit(1);
    if (!t || t.deletedAt) return null;
    return {
      tenantId: t.id,
      firmName: t.displayName,
      logoUrl: t.logoUrl,
      primaryColor: t.primaryColor,
      arn: t.arn,
      enabled: t.enabled,
    };
  });
}

/** The firm's link, made the first time anyone asks for it. */
export async function ensureRiskFormLink(tx: Tx, tenantId: string): Promise<{ token: string; enabled: boolean }> {
  // Only fills an empty token, so two people opening the page at once end up
  // with the same link rather than one silently replacing the other's.
  await tx.execute(sql`
    UPDATE tenants SET risk_form_token = ${newRiskFormToken()}
    WHERE id = ${tenantId}::uuid AND risk_form_token IS NULL
  `);
  const [t] = await tx
    .select({ token: tenants.riskFormToken, enabled: tenants.riskFormEnabled })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!t?.token) throw new Error("risk-profile link could not be created");
  return { token: t.token, enabled: t.enabled };
}

/** A new link; the old one stops working at once. */
export async function replaceRiskFormToken(tx: Tx, tenantId: string): Promise<void> {
  await tx
    .update(tenants)
    .set({ riskFormToken: newRiskFormToken(), updatedAt: new Date() } as any)
    .where(eq(tenants.id, tenantId));
}

export async function setRiskFormEnabled(tx: Tx, tenantId: string, enabled: boolean): Promise<void> {
  await tx
    .update(tenants)
    .set({ riskFormEnabled: enabled, updatedAt: new Date() } as any)
    .where(eq(tenants.id, tenantId));
}

/* ------------------------------------------------------------------ */
/* What the client types                                               */
/* ------------------------------------------------------------------ */

/** A PAN (or the identity number a firm keeps in that column): upper-case letters and digits. */
export function cleanIdNumber(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.replace(/\s+/g, "").toUpperCase();
  return /^[A-Z0-9]{6,20}$/.test(v) ? v : null;
}

/** The last ten digits of a mobile number typed with or without +91 / 91 / 0. */
export function cleanMobile(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : null;
}

/* ------------------------------------------------------------------ */
/* Wrong guesses                                                       */
/* ------------------------------------------------------------------ */

/** Wrong PAN + mobile pairs allowed per hour, per PAN and per address. */
export const MISS_LIMITS = { perPan: 8, perAddress: 20, windowMs: 60 * 60 * 1000 } as const;

const misses = new Map<string, { count: number; resetAt: number }>();

function missKey(kind: "pan" | "ip", id: string) {
  return `${kind}:${id}`;
}

/** True once a PAN or an address has used up its wrong guesses for the hour. */
export function missBudgetSpent(pan: string, ip: string, now = Date.now()): boolean {
  const spent = (key: string, limit: number) => {
    const b = misses.get(key);
    return !!b && b.resetAt > now && b.count >= limit;
  };
  return spent(missKey("pan", pan), MISS_LIMITS.perPan) || spent(missKey("ip", ip), MISS_LIMITS.perAddress);
}

export function recordMiss(pan: string, ip: string, now = Date.now()): void {
  for (const key of [missKey("pan", pan), missKey("ip", ip)]) {
    const b = misses.get(key);
    if (!b || b.resetAt <= now) misses.set(key, { count: 1, resetAt: now + MISS_LIMITS.windowMs });
    else b.count += 1;
  }
  if (misses.size > 5000) {
    for (const [k, b] of misses) if (b.resetAt <= now) misses.delete(k);
  }
}

/** Test hook. */
export function resetMissesForTest(): void {
  misses.clear();
}

/* ------------------------------------------------------------------ */
/* Finding the client                                                  */
/* ------------------------------------------------------------------ */

export type FoundClient = {
  id: string;
  name: string;
  isMinor: boolean;
  /** When their current profile was signed, or null when they have none. */
  profiledAt: string | null;
};

/**
 * The ONE live client whose PAN is `pan` and who holds `mobile` (phone,
 * alternate or WhatsApp number). A PAN that was merged away resolves to the
 * surviving record. Null when nobody matches, or the match is ambiguous.
 */
export async function findClientByPanAndMobile(
  tx: Tx,
  tenantId: string,
  pan: string,
  mobile: string
): Promise<FoundClient | null> {
  const digits = (col: string) => sql.raw(`right(regexp_replace(coalesce(i.${col}, ''), '\\D', '', 'g'), 10)`);
  const rows = (
    await tx.execute(sql`
      WITH RECURSIVE hit AS (
        SELECT i.id, i.merged_into_id, 0 AS depth FROM investors i
         WHERE i.tenant_id = ${tenantId}::uuid AND upper(i.pan) = ${pan}
        UNION ALL
        SELECT s.id, s.merged_into_id, hit.depth + 1 FROM investors s JOIN hit ON s.id = hit.merged_into_id
         WHERE s.tenant_id = ${tenantId}::uuid AND hit.depth < 10
      )
      SELECT DISTINCT i.id::text AS id, i.name, i.investor_category, i.is_minor, i.risk_profile_signed_at,
             ${businessRecordSql("i")} AS business
        FROM hit JOIN investors i ON i.id = hit.id
       WHERE hit.merged_into_id IS NULL
         AND i.deleted_at IS NULL
         AND (${digits("phone")} = ${mobile} OR ${digits("alternate_phone")} = ${mobile} OR ${digits("whatsapp_phone")} = ${mobile})
       LIMIT 5
    `)
  ).rows as Array<{
    id: string;
    name: string;
    investor_category: string | null;
    is_minor: boolean | null;
    risk_profile_signed_at: string | Date | null;
    business: boolean;
  }>;
  // The owner answers for themself, not the sole proprietorship on the same PAN.
  const owners = rows.filter((x) => !x.business);
  const found = owners.length ? owners : rows;
  if (found.length !== 1) return null;
  const r = found[0]!;
  return {
    id: r.id,
    name: r.name,
    isMinor: isMinorClient({ investorCategory: r.investor_category, isMinor: r.is_minor }),
    profiledAt: r.risk_profile_signed_at ? new Date(r.risk_profile_signed_at).toISOString() : null,
  };
}

export type LookupOutcome =
  | { kind: "found"; path: string; mode: "fresh" | "reprofile"; profiledAt: string | null }
  | { kind: "not_found" }
  | { kind: "minor" }
  | { kind: "blocked" };

/**
 * PAN + mobile in, the client's own questionnaire out. Never throws on a
 * wrong pair — that is `not_found`, and it counts against the budget.
 */
export async function openClientQuestionnaire(input: {
  tenantId: string;
  pan: string;
  mobile: string;
  ip: string;
  userAgent: string;
}): Promise<LookupOutcome> {
  if (missBudgetSpent(input.pan, input.ip)) return { kind: "blocked" };

  const client = await withTenant(input.tenantId, (tx) => findClientByPanAndMobile(tx, input.tenantId, input.pan, input.mobile));
  if (!client) {
    recordMiss(input.pan, input.ip);
    return { kind: "not_found" };
  }
  if (client.isMinor) return { kind: "minor" };

  const { token } = await createShareToken({
    tenantId: input.tenantId,
    kind: "risk_profile",
    subjectType: "investor",
    subjectId: client.id,
    expiresInDays: GENERAL_LINK_TOKEN_DAYS,
    payload: { via: "general_link" },
  });

  await withTenant(input.tenantId, (tx) =>
    recordAudit(tx, {
      tenantId: input.tenantId,
      actorType: "system",
      action: "risk_profile.general_link_opened",
      entityType: "investor",
      entityId: client.id,
      // Never the PAN or the mobile that were typed.
      after: { mode: client.profiledAt ? "reprofile" : "fresh" },
      ipAddress: input.ip || null,
      userAgent: input.userAgent || null,
    })
  );

  return {
    kind: "found",
    path: `/r/${token}`,
    mode: client.profiledAt ? "reprofile" : "fresh",
    profiledAt: client.profiledAt,
  };
}
