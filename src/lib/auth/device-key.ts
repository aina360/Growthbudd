/**
 * Sign in with fingerprint / Face ID (mobile app).
 *
 * The phone checks the person; what reaches the server is a random key the phone
 * keeps in its secure storage and hands over only after that check. The key is a
 * row in user_sessions, so everything that signs a person out (password reset,
 * "sign out everywhere", a change of access, leaving the firm, removing the device
 * from "Your devices") ends it as well. Only its hash is stored.
 *
 * It is made by someone already signed in with password (and code), lasts 30 days
 * from the last use, and never stands in for a second factor the person did not
 * give when it was made.
 */
import { createHash, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { withSystem, withTenant } from "@/db/client";
import { recordAudit } from "@/lib/audit";
import { issueSessionToken } from "./issue-session";
import { rolesArePlatformAdmin, type SessionUser } from "./jwt";

export const DEVICE_KEY_DAYS = 30;

/** "key2:" was made by someone with two-factor sign-in on. */
const PLAIN = "key:", WITH_2FA = "key2:";
const hash = (key: string) => createHash("sha256").update(key).digest("hex");
const idsOf = (key: string) => [PLAIN + hash(key), WITH_2FA + hash(key)];

/** A session made with a key carries the key's row in its own id: ending one ends the other. */
export const keyRowOf = (sid: string | null | undefined): string | null => /^([0-9a-f-]{36}):/.exec(sid ?? "")?.[1] ?? null;

export async function createDeviceKey(session: SessionUser, from: { userAgent: string; ip: string | null }): Promise<string | null> {
  if (rolesArePlatformAdmin(session.roles)) return null;
  const key = randomBytes(32).toString("base64url");
  await withTenant(session.tenantId, async (tx) => {
    const device = /CFNetwork|iPhone|iOS/i.test(from.userAgent) ? "iPhone app" : /okhttp|android/i.test(from.userAgent) ? "Android app" : "Mobile app";
    await tx.execute(sql`
      INSERT INTO user_sessions (tenant_id, user_id, session_id, device_name, user_agent, ip_address, created_at)
      SELECT u.tenant_id, u.id, (CASE WHEN u.two_fa_enabled THEN ${WITH_2FA}::text ELSE ${PLAIN}::text END) || ${hash(key)}::text,
             ${`${device} (fingerprint / Face ID sign-in)`}, ${from.userAgent.slice(0, 500)}, ${from.ip}, now()
        FROM users u WHERE u.id = ${session.userId}::uuid AND u.tenant_id = ${session.tenantId}::uuid`);
    await recordAudit(tx, { tenantId: session.tenantId, actorUserId: session.userId, action: "user.device_sign_in_on", entityType: "user", entityId: session.userId });
  });
  return key;
}

type KeyOwner = {
  key_id: string; made_at: string; id: string; tenant_id: string; branch_id: string | null; email: string; name: string;
  roles: string[] | null; permissions: string[] | null;
};

/** A fresh session for the key's owner, or null when the key no longer signs anyone in. */
export async function signInWithDeviceKey(key: string) {
  const owner = await withSystem(async (tx) => {
    const r = await tx.execute(sql`
      SELECT s.id AS key_id, s.created_at AS made_at, u.id, u.tenant_id, u.branch_id, u.email, u.name, u.roles, u.permissions
        FROM user_sessions s
        JOIN users u ON u.id = s.user_id AND u.tenant_id = s.tenant_id
        JOIN tenants t ON t.id = u.tenant_id
       WHERE s.session_id IN (${sql.join(idsOf(key).map((i) => sql`${i}`), sql`, `)})
         AND s.revoked_at IS NULL AND s.last_seen_at > now() - ${DEVICE_KEY_DAYS}::int * interval '1 day'
         AND u.status = 'active' AND u.deleted_at IS NULL AND t.deleted_at IS NULL
         AND (u.sessions_invalid_after IS NULL OR s.created_at >= u.sessions_invalid_after)
         AND (s.session_id LIKE ${WITH_2FA + "%"} OR NOT (COALESCE(u.two_fa_enabled, false) OR COALESCE(t.require_2fa, false)))
       LIMIT 1`);
    const row = (r.rows[0] ?? null) as KeyOwner | null;
    if (!row || rolesArePlatformAdmin(row.roles)) return null;
    await tx.execute(sql`UPDATE user_sessions SET last_seen_at = now() WHERE id = ${row.key_id}::uuid`);
    await tx.execute(sql`UPDATE users SET last_login_at = now() WHERE id = ${row.id}::uuid`);
    return row;
  });
  if (!owner) return null;
  const token = await issueSessionToken(
    { userId: owner.id, tenantId: owner.tenant_id, branchId: owner.branch_id, roles: owner.roles, email: owner.email, name: owner.name, permissions: owner.permissions },
    // The password was last given when the key was made, not now.
    { sid: `${owner.key_id}:${crypto.randomUUID()}`, authTime: Math.floor(new Date(owner.made_at).getTime() / 1000) },
  );
  return { token, user: { id: owner.id, name: owner.name, email: owner.email, roles: owner.roles ?? [] } };
}

/** Turned off on the phone. Holding the key is enough to end it. */
export async function endDeviceKey(key: string): Promise<void> {
  await withSystem((tx) => tx.execute(sql`
    UPDATE user_sessions SET revoked_at = now(), updated_at = now()
     WHERE session_id IN (${sql.join(idsOf(key).map((i) => sql`${i}`), sql`, `)}) AND revoked_at IS NULL`));
}
