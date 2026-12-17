/**
 * The signed-in client (client_sessions, 0364). Server only.
 *
 * The cookie is "<tenant>.<random token>"; the row keeps only sha256(token),
 * so a database read never yields a usable cookie. The tenant in the cookie is
 * just the address: the row must exist under that tenant's RLS to count.
 */
import crypto from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import {
  CLIENT_COOKIE, SESSION_MAX_MS, SESSION_TOUCH_MS, VIEW_COOKIE,
  parseClientCookie, sessionAlive, viewableMembers, type Channel, type FamilyMember,
} from "./core";
import { loadFamilyMembers } from "./family";
import { firstOf } from "./rows";

export type ClientSession = {
  sessionId: string;
  tenantId: string;
  investorId: string;
  name: string;
  /** Everyone this client may open (themself first). */
  members: FamilyMember[];
  /** The member being looked at now. */
  viewing: FamilyMember;
};

const hashToken = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

/** Start a session for this client; returns the cookie value. */
export async function startClientSession(
  tx: Tx,
  args: { tenantId: string; investorId: string; via: Channel; ip: string | null; userAgent: string | null },
): Promise<string> {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = new Date();
  await tx.execute(sql`
    INSERT INTO client_sessions (tenant_id, investor_id, token_hash, login_via, ip, user_agent, created_at, last_seen_at, expires_at)
    VALUES (${args.tenantId}::uuid, ${args.investorId}::uuid, ${hashToken(token)}, ${args.via}, ${args.ip}, ${args.userAgent?.slice(0, 300) ?? null},
            ${now}, ${now}, ${new Date(now.getTime() + SESSION_MAX_MS)})`);
  await tx.execute(sql`
    INSERT INTO client_portal_status (tenant_id, investor_id, first_login_at, last_login_at, login_count)
    VALUES (${args.tenantId}::uuid, ${args.investorId}::uuid, ${now}, ${now}, 1)
    ON CONFLICT (tenant_id, investor_id) DO UPDATE
       SET first_login_at = COALESCE(client_portal_status.first_login_at, EXCLUDED.first_login_at),
           last_login_at = EXCLUDED.last_login_at,
           login_count = client_portal_status.login_count + 1`);
  return `${args.tenantId}.${token}`;
}

export const cookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: Math.floor(SESSION_MAX_MS / 1000),
};

type Row = { id: string; investor_id: string; created_at: Date; last_seen_at: Date; expires_at: Date; revoked_at: Date | null; name: string };

/**
 * The client signed in on this request, or null. Checks the firm still has
 * client login on and the client is not switched off, and touches last_seen_at.
 */
export async function readClientSession(): Promise<ClientSession | null> {
  const jar = await cookies();
  const parsed = parseClientCookie(jar.get(CLIENT_COOKIE)?.value);
  if (!parsed) return null;
  const wantView = jar.get(VIEW_COOKIE)?.value ?? null;
  try {
    return await withTenant(parsed.tenantId, async (tx) => {
      const r = await tx.execute(sql`
        SELECT s.id, s.investor_id, s.created_at, s.last_seen_at, s.expires_at, s.revoked_at, i.name
          FROM client_sessions s
          JOIN investors i ON i.id = s.investor_id AND i.deleted_at IS NULL AND i.merged_into_id IS NULL
          JOIN client_portal_settings cps ON cps.tenant_id = s.tenant_id AND cps.enabled
          LEFT JOIN client_portal_status st ON st.tenant_id = s.tenant_id AND st.investor_id = s.investor_id
         WHERE s.tenant_id = ${parsed.tenantId}::uuid AND s.token_hash = ${hashToken(parsed.token)}
           AND st.disabled_at IS NULL
         LIMIT 1`);
      const raw = firstOf<{ [K in keyof Row]: K extends "created_at" | "last_seen_at" | "expires_at" | "revoked_at" ? string | Date | null : Row[K] }>(r);
      if (!raw) return null;
      const row: Row = {
        ...raw,
        created_at: new Date(raw.created_at ?? 0), last_seen_at: new Date(raw.last_seen_at ?? 0),
        expires_at: new Date(raw.expires_at ?? 0), revoked_at: raw.revoked_at ? new Date(raw.revoked_at) : null,
      };
      const now = new Date();
      if (!sessionAlive({ createdAt: row.created_at, lastSeenAt: row.last_seen_at, expiresAt: row.expires_at, revokedAt: row.revoked_at }, now)) return null;
      if (now.getTime() - row.last_seen_at.getTime() > SESSION_TOUCH_MS) {
        await tx.execute(sql`UPDATE client_sessions SET last_seen_at = ${now} WHERE id = ${row.id}::uuid`);
      }
      const family = await loadFamilyMembers(tx, parsed.tenantId, row.investor_id);
      const members = viewableMembers(row.investor_id, family);
      const self = members[0] ?? { id: row.investor_id, name: row.name, relation: null, isHead: false, isMinor: false, sharedWithHead: false };
      const viewing = members.find((m) => m.id === wantView) ?? self;
      return {
        sessionId: row.id, tenantId: parsed.tenantId, investorId: row.investor_id, name: row.name,
        members: members.length ? members : [self], viewing,
      };
    });
  } catch {
    return null;
  }
}

/** For a page: the client, or off to the sign-in page. */
export async function requireClient(): Promise<ClientSession> {
  const s = await readClientSession();
  if (!s) redirect("/client/login");
  return s;
}

export async function endClientSession(): Promise<void> {
  const jar = await cookies();
  const parsed = parseClientCookie(jar.get(CLIENT_COOKIE)?.value);
  if (parsed) {
    try {
      await withTenant(parsed.tenantId, (tx) =>
        tx.execute(sql`UPDATE client_sessions SET revoked_at = now()
                        WHERE tenant_id = ${parsed.tenantId}::uuid AND token_hash = ${hashToken(parsed.token)}`));
    } catch { /* the cookie goes either way */ }
  }
}

/** Caller's IP and browser, for the session row. */
export async function requestMeta(): Promise<{ ip: string | null; userAgent: string | null }> {
  const h = await headers();
  return {
    ip: (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "").trim() || null,
    userAgent: h.get("user-agent"),
  };
}
