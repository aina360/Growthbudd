/**
 * Team Chat — every read and write. One rule runs through all of it: a chat is
 * open only to the people in it. Being the owner opens nobody else's chat.
 *
 * Each change takes the room's next number (`nextRev`), which locks the room
 * row: changes to one chat are committed in order, so a screen that asks for
 * "everything after N" never misses one.
 */

import { sql, type SQL } from "drizzle-orm";
import type { withTenant } from "@/db/client";
import { primaryRoleLabel, rolesHolding } from "@/lib/auth/rbac";
import {
  MAX_GROUP, directKey, previewText,
  type ChatFile, type ChatMessage, type ChatPerson, type ChatRoomDetail, type ChatRoomRow, type RoomChange,
} from "./rules";

type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];
type Me = { tenantId: string; userId: string };
type Row = Record<string, unknown>;

const fail = (status: number, message: string) => Object.assign(new Error(message), { status });
const NOT_FOUND = "This chat is not available.";
const rows = async (tx: Tx, q: SQL) => (await tx.execute(q)).rows as Row[];
const iso = (v: unknown) => new Date(v as string).toISOString();
const str = (v: unknown) => (v == null ? null : String(v));
const ids = (list: string[]) => sql`ARRAY[${sql.join(list.map((i) => sql`${i}`), sql`, `)}]::uuid[]`;
const list = (names: string[]) => names.join(", ");

/**
 * People who can be written to: working here, and allowed team chat — the same
 * answer as can(roles, "chat.use", permissions) gives them when they open it.
 */
const teamMember = (alias: string) => {
  const u = sql.raw(alias);
  return sql`(${u}.status IN ('active', 'offboarding') AND ${u}.deleted_at IS NULL AND ('owner' = ANY(${u}.roles) OR CASE
    WHEN jsonb_typeof(${u}.permissions) = 'array' AND ${u}.permissions <> '[]'::jsonb THEN ${u}.permissions @> '["chat.use"]'::jsonb
    ELSE ${u}.roles && ARRAY[${sql.join(rolesHolding("chat.use").map((r) => sql`${r}`), sql`, `)}]::text[] END))`;
};

export async function listPeople(tx: Tx, me: Me): Promise<ChatPerson[]> {
  const r = await rows(tx, sql`
    SELECT u.id, u.name, u.roles, u.avatar_url FROM users u
    WHERE u.tenant_id = ${me.tenantId}::uuid AND u.id <> ${me.userId}::uuid AND ${teamMember("u")}
    ORDER BY lower(u.name)`);
  return r.map((u) => ({ id: String(u.id), name: String(u.name), role: primaryRoleLabel((u.roles as string[]) ?? []), avatarUrl: str(u.avatar_url) }));
}

export async function listRooms(tx: Tx, me: Me): Promise<ChatRoomRow[]> {
  const r = await rows(tx, sql`
    SELECT r.id, r.kind, r.name, r.last_seq, m.muted, COALESCE(r.last_message_at, r.created_at) AS last_at,
           o.id AS other_id, o.name AS other_name, o.avatar_url AS other_avatar, o.ok AS other_ok,
           (SELECT count(*)::int FROM chat_members c WHERE c.room_id = r.id AND c.left_at IS NULL) AS members,
           l.kind AS l_kind, l.sender_id AS l_sender_id, l.sender AS l_sender, left(l.body, 200) AS l_body, l.deleted_at AS l_deleted,
           (SELECT count(*)::int FROM chat_files f WHERE f.message_id = l.id) AS l_files,
           (SELECT f.file_name FROM chat_files f WHERE f.message_id = l.id ORDER BY f.created_at, f.id LIMIT 1) AS l_file,
           (SELECT count(*)::int FROM (
              SELECT 1 FROM chat_messages x
              WHERE x.room_id = r.id AND x.seq > m.last_read_seq AND x.sender_id IS DISTINCT FROM m.user_id AND x.deleted_at IS NULL
                AND (x.kind = 'text' OR x.seq = m.joined_seq)
              LIMIT 100) n) AS unread
    FROM chat_members m
    JOIN chat_rooms r ON r.id = m.room_id AND r.tenant_id = ${me.tenantId}::uuid
    LEFT JOIN LATERAL (
      SELECT u.id, u.name, u.avatar_url, ${teamMember("u")} AS ok
      FROM chat_members c JOIN users u ON u.id = c.user_id
      WHERE c.room_id = r.id AND c.user_id <> m.user_id AND r.kind = 'direct' LIMIT 1) o ON TRUE
    LEFT JOIN LATERAL (
      SELECT x.id, x.kind, x.body, x.deleted_at, x.sender_id, u.name AS sender
      FROM chat_messages x LEFT JOIN users u ON u.id = x.sender_id
      WHERE x.room_id = r.id AND x.seq = r.last_seq) l ON TRUE
    WHERE m.tenant_id = ${me.tenantId}::uuid AND m.user_id = ${me.userId}::uuid AND m.left_at IS NULL
      -- A one-to-one chat nobody has written in yet is not a chat.
      AND (r.kind = 'group' OR r.last_seq > 0)
    ORDER BY last_at DESC, r.id
    LIMIT 300`);
  return r.map((x) => ({
    id: String(x.id),
    kind: x.kind as "direct" | "group",
    name: String(x.kind === "direct" ? x.other_name ?? "Former colleague" : x.name),
    avatarUrl: str(x.other_avatar),
    userId: str(x.other_id),
    open: x.kind === "group" || x.other_ok === true,
    members: Number(x.members),
    muted: x.muted === true,
    unread: Number(x.unread),
    lastSeq: Number(x.last_seq),
    lastAt: iso(x.last_at),
    last: x.l_kind
      ? {
          kind: x.l_kind as "text" | "system", mine: x.l_sender_id === me.userId, sender: str(x.l_sender),
          body: x.l_deleted ? null : str(x.l_body), deleted: !!x.l_deleted, files: Number(x.l_files), fileName: str(x.l_file),
        }
      : null,
  }));
}

/** My place in a chat, or a 404: someone outside it cannot tell that it exists. */
async function membership(tx: Tx, me: Me, roomId: string) {
  const [r] = await rows(tx, sql`
    SELECT r.kind, r.name, m.is_admin, m.muted FROM chat_members m
    JOIN chat_rooms r ON r.id = m.room_id
    WHERE m.room_id = ${roomId}::uuid AND m.user_id = ${me.userId}::uuid AND m.left_at IS NULL
      AND m.tenant_id = ${me.tenantId}::uuid AND r.tenant_id = ${me.tenantId}::uuid`);
  if (!r) throw fail(404, NOT_FOUND);
  return { kind: r.kind as "direct" | "group", name: str(r.name), isAdmin: r.is_admin === true, muted: r.muted === true };
}

/** The room's next number. Locks the room until this transaction ends. */
async function nextRev(tx: Tx, me: Me, roomId: string): Promise<number> {
  const [r] = await rows(tx, sql`UPDATE chat_rooms SET rev = rev + 1, updated_at = now() WHERE id = ${roomId}::uuid AND tenant_id = ${me.tenantId}::uuid RETURNING rev`);
  if (!r) throw fail(404, NOT_FOUND);
  return Number(r.rev);
}

async function lockRoom(tx: Tx, me: Me, roomId: string) {
  await rows(tx, sql`SELECT 1 FROM chat_rooms WHERE id = ${roomId}::uuid AND tenant_id = ${me.tenantId}::uuid FOR UPDATE`);
  return membership(tx, me, roomId);
}

async function insertMessage(tx: Tx, me: Me, roomId: string, m: { kind: "text" | "system"; body: string | null; replyToId?: string | null; clientKey?: string | null }) {
  const seq = await nextRev(tx, me, roomId);
  const [r] = await rows(tx, sql`
    INSERT INTO chat_messages (tenant_id, room_id, seq, rev, kind, sender_id, body, reply_to_id, client_key)
    VALUES (${me.tenantId}::uuid, ${roomId}::uuid, ${seq}, ${seq}, ${m.kind}, ${me.userId}::uuid, ${m.body}, ${m.replyToId ?? null}::uuid, ${m.clientKey ?? null})
    RETURNING id`);
  await tx.execute(sql`UPDATE chat_rooms SET last_seq = ${seq}, last_message_at = now() WHERE id = ${roomId}::uuid`);
  // Writing in a chat is reading it.
  await tx.execute(sql`UPDATE chat_members SET last_read_seq = GREATEST(last_read_seq, ${seq}) WHERE room_id = ${roomId}::uuid AND user_id = ${me.userId}::uuid`);
  return { id: String(r.id), seq };
}

/** The named people who may be added, as {id, name}. Anyone else is refused, not skipped. */
async function pickPeople(tx: Tx, me: Me, userIds: string[]) {
  const want = [...new Set(userIds.map((u) => u.toLowerCase()))].filter((u) => u !== me.userId.toLowerCase());
  if (!want.length) throw fail(400, "Pick at least one person.");
  const r = await rows(tx, sql`SELECT u.id, u.name FROM users u WHERE u.tenant_id = ${me.tenantId}::uuid AND u.id = ANY(${ids(want)}) AND ${teamMember("u")} ORDER BY lower(u.name)`);
  if (r.length !== want.length) throw fail(400, "Someone you picked is not on team chat.");
  return r.map((u) => ({ id: String(u.id), name: String(u.name) }));
}

const myName = async (tx: Tx, me: Me) => String((await rows(tx, sql`SELECT name FROM users WHERE id = ${me.userId}::uuid AND tenant_id = ${me.tenantId}::uuid`))[0]?.name ?? "Someone");

/** Adds people (again), so that the line saying so is unread for them and what came before is not. */
async function join(tx: Tx, me: Me, roomId: string, people: { id: string }[], seq: number) {
  await tx.execute(sql`
    INSERT INTO chat_members (room_id, user_id, tenant_id, joined_seq, last_read_seq)
    SELECT ${roomId}::uuid, p, ${me.tenantId}::uuid, ${seq}, ${seq - 1} FROM unnest(${ids(people.map((p) => p.id))}) p
    ON CONFLICT (room_id, user_id) DO UPDATE
      SET left_at = NULL, is_admin = false, joined_seq = EXCLUDED.joined_seq, last_read_seq = EXCLUDED.last_read_seq`);
}

export async function openDirect(tx: Tx, me: Me, userId: string): Promise<string> {
  const [other] = await pickPeople(tx, me, [userId]);
  const key = directKey(me.userId, other.id);
  await tx.execute(sql`
    INSERT INTO chat_rooms (tenant_id, kind, direct_key, created_by) VALUES (${me.tenantId}::uuid, 'direct', ${key}, ${me.userId}::uuid)
    ON CONFLICT (tenant_id, direct_key) WHERE direct_key IS NOT NULL DO NOTHING`);
  const [r] = await rows(tx, sql`SELECT id FROM chat_rooms WHERE tenant_id = ${me.tenantId}::uuid AND direct_key = ${key}`);
  const roomId = String(r.id);
  await tx.execute(sql`
    INSERT INTO chat_members (room_id, user_id, tenant_id)
    SELECT ${roomId}::uuid, p, ${me.tenantId}::uuid FROM unnest(${ids([me.userId, other.id])}) p
    ON CONFLICT (room_id, user_id) DO NOTHING`);
  return roomId;
}

export async function createGroup(tx: Tx, me: Me, name: string, userIds: string[]): Promise<string> {
  const people = await pickPeople(tx, me, userIds);
  const [r] = await rows(tx, sql`INSERT INTO chat_rooms (tenant_id, kind, name, created_by) VALUES (${me.tenantId}::uuid, 'group', ${name}, ${me.userId}::uuid) RETURNING id`);
  const roomId = String(r.id);
  await tx.execute(sql`INSERT INTO chat_members (room_id, user_id, tenant_id, is_admin) VALUES (${roomId}::uuid, ${me.userId}::uuid, ${me.tenantId}::uuid, true)`);
  const { seq } = await insertMessage(tx, me, roomId, { kind: "system", body: `${await myName(tx, me)} created the group and added ${list(people.map((p) => p.name))}` });
  await join(tx, me, roomId, people, seq);
  return roomId;
}

async function membersOf(tx: Tx, me: Me, roomId: string) {
  const r = await rows(tx, sql`
    SELECT u.id, u.name, u.roles, u.avatar_url, m.is_admin, ${teamMember("u")} AS ok
    FROM chat_members m JOIN users u ON u.id = m.user_id
    WHERE m.room_id = ${roomId}::uuid AND m.tenant_id = ${me.tenantId}::uuid AND m.left_at IS NULL
    ORDER BY m.is_admin DESC, lower(u.name)`);
  return r.map((u) => ({
    id: String(u.id), name: String(u.name), role: primaryRoleLabel((u.roles as string[]) ?? []), avatarUrl: str(u.avatar_url),
    isAdmin: u.is_admin === true, active: u.ok === true,
  }));
}

/** A group's admins run it. When none of them is in the firm any more, everyone in it may. */
const mayManage = (kind: string, isAdmin: boolean, members: { isAdmin: boolean; active: boolean }[]) =>
  kind === "group" && (isAdmin || !members.some((m) => m.isAdmin && m.active));

export async function getRoom(tx: Tx, me: Me, roomId: string): Promise<ChatRoomDetail> {
  const room = await membership(tx, me, roomId);
  const members = await membersOf(tx, me, roomId);
  return {
    id: roomId, kind: room.kind, muted: room.muted, members,
    name: room.kind === "group" ? room.name ?? "Group" : members.find((m) => m.id !== me.userId)?.name ?? "Former colleague",
    canManage: mayManage(room.kind, room.isAdmin, members),
  };
}

export async function changeRoom(tx: Tx, me: Me, roomId: string, c: RoomChange): Promise<void> {
  if (c.action === "mute") {
    await membership(tx, me, roomId);
    await tx.execute(sql`UPDATE chat_members SET muted = ${c.muted} WHERE room_id = ${roomId}::uuid AND user_id = ${me.userId}::uuid`);
    return;
  }
  const room = await lockRoom(tx, me, roomId);
  if (room.kind !== "group") throw fail(400, "Only a group can be changed.");
  const members = await membersOf(tx, me, roomId);
  const say = async (what: string) => insertMessage(tx, me, roomId, { kind: "system", body: `${await myName(tx, me)} ${what}` });
  const out = (userId: string) => tx.execute(sql`UPDATE chat_members SET left_at = now(), is_admin = false WHERE room_id = ${roomId}::uuid AND user_id = ${userId}::uuid`);

  if (c.action === "leave") {
    await say("left");
    await out(me.userId);
    // The last admin leaving hands the group to whoever has been in it longest.
    const rest = members.filter((m) => m.id !== me.userId);
    if (!rest.some((m) => m.isAdmin && m.active)) {
      await tx.execute(sql`
        UPDATE chat_members SET is_admin = true WHERE room_id = ${roomId}::uuid AND user_id = (
          SELECT m.user_id FROM chat_members m JOIN users u ON u.id = m.user_id
          WHERE m.room_id = ${roomId}::uuid AND m.left_at IS NULL AND ${teamMember("u")} ORDER BY m.created_at, m.user_id LIMIT 1)`);
    }
    return;
  }

  if (!mayManage(room.kind, room.isAdmin, members)) throw fail(403, "Only a group admin can do this.");
  if (c.action === "rename") {
    if (c.name === room.name) return;
    await tx.execute(sql`UPDATE chat_rooms SET name = ${c.name} WHERE id = ${roomId}::uuid AND tenant_id = ${me.tenantId}::uuid`);
    await say(`renamed the group to "${c.name}"`);
    return;
  }
  if (c.action === "add") {
    const people = (await pickPeople(tx, me, c.userIds)).filter((p) => !members.some((m) => m.id === p.id));
    if (!people.length) return;
    if (members.length + people.length > MAX_GROUP) throw fail(400, `A group holds up to ${MAX_GROUP} people.`);
    const { seq } = await say(`added ${list(people.map((p) => p.name))}`);
    await join(tx, me, roomId, people, seq);
    return;
  }
  const target = members.find((m) => m.id === c.userId);
  if (!target) throw fail(400, "That person is not in this group.");
  if (c.action === "remove") {
    if (target.id === me.userId) throw fail(400, "Use Leave group to leave.");
    await say(`removed ${target.name}`);
    await out(target.id);
    return;
  }
  if (!c.isAdmin && !members.some((m) => m.isAdmin && m.active && m.id !== target.id)) throw fail(400, "A group needs at least one admin.");
  if (target.isAdmin !== c.isAdmin) {
    await tx.execute(sql`UPDATE chat_members SET is_admin = ${c.isAdmin} WHERE room_id = ${roomId}::uuid AND user_id = ${target.id}::uuid`);
    await say(c.isAdmin ? `made ${target.name} an admin` : `removed ${target.name} as admin`);
  }
}

const PAGE = 40;

/**
 * Messages of one chat: the latest page, the page before `before` (a place in
 * the chat), or everything new or changed since `after` (a room number).
 */
export async function readMessages(tx: Tx, me: Me, roomId: string, at: { before?: number; after?: number }) {
  await membership(tx, me, roomId);
  const since = at.after != null;
  const n = since ? 200 : PAGE;
  const r = await rows(tx, sql`
    SELECT x.id, x.seq, x.rev, x.kind, x.sender_id, u.name AS sender, x.body, x.deleted_at, x.created_at, x.client_key,
           q.id AS q_id, qu.name AS q_sender, left(q.body, 160) AS q_body, q.deleted_at AS q_deleted,
           (SELECT f.file_name FROM chat_files f WHERE f.message_id = q.id ORDER BY f.created_at, f.id LIMIT 1) AS q_file,
           (SELECT json_agg(json_build_object('id', f.id, 'name', f.file_name, 'type', f.content_type, 'size', f.size_bytes) ORDER BY f.created_at, f.id)
              FROM chat_files f WHERE f.message_id = x.id) AS files
    FROM chat_messages x
    LEFT JOIN users u ON u.id = x.sender_id
    LEFT JOIN chat_messages q ON q.id = x.reply_to_id
    LEFT JOIN users qu ON qu.id = q.sender_id
    WHERE x.room_id = ${roomId}::uuid AND x.tenant_id = ${me.tenantId}::uuid
      ${since ? sql`AND x.rev > ${at.after}` : at.before != null ? sql`AND x.seq < ${at.before}` : sql``}
    ORDER BY ${since ? sql`x.rev` : sql`x.seq DESC`}
    LIMIT ${n + 1}`);
  const more = r.length > n;
  const messages: ChatMessage[] = r.slice(0, n).map((x) => ({
    id: String(x.id), seq: Number(x.seq), rev: Number(x.rev), kind: x.kind as "text" | "system",
    senderId: str(x.sender_id), sender: str(x.sender), body: str(x.body), deleted: !!x.deleted_at, at: iso(x.created_at),
    // Only its sender needs it, to match the line already on their screen.
    clientKey: x.sender_id === me.userId ? str(x.client_key) : null,
    replyTo: x.q_id ? { id: String(x.q_id), sender: str(x.q_sender), text: x.q_deleted ? "Message deleted" : str(x.q_body) || str(x.q_file) || "" } : null,
    files: (x.files as ChatFile[] | null) ?? [],
  }));
  if (!since) messages.reverse();
  const reads = await rows(tx, sql`SELECT user_id, last_read_seq FROM chat_members WHERE room_id = ${roomId}::uuid AND tenant_id = ${me.tenantId}::uuid AND left_at IS NULL AND user_id <> ${me.userId}::uuid`);
  return { messages, more, reads: reads.map((x) => ({ userId: String(x.user_id), seq: Number(x.last_read_seq) })) };
}

export async function markRead(tx: Tx, me: Me, roomId: string, seq: number): Promise<void> {
  await membership(tx, me, roomId);
  await tx.execute(sql`
    UPDATE chat_members m SET last_read_seq = LEAST(${seq}, r.last_seq) FROM chat_rooms r
    WHERE r.id = m.room_id AND m.room_id = ${roomId}::uuid AND m.user_id = ${me.userId}::uuid AND m.last_read_seq < LEAST(${seq}, r.last_seq)`);
}

export type ChatNews = { title: string; body: string; people: string[] };

/**
 * What a phone should be told about a message, and whose: people in the chat who
 * have not read it, have not muted it, and did not write it. Null = nothing to say.
 * Without `seq`, the line I just wrote by starting a group or adding people: only
 * the people it brought in are told.
 */
export async function newsFor(tx: Tx, me: Me, roomId: string, seq?: number): Promise<ChatNews | null> {
  const [x] = await rows(tx, sql`
    SELECT r.kind AS room_kind, r.name AS room, x.kind, left(x.body, 300) AS body, u.name AS sender,
           (SELECT count(*)::int FROM chat_files f WHERE f.message_id = x.id) AS files,
           (SELECT f.file_name FROM chat_files f WHERE f.message_id = x.id ORDER BY f.created_at, f.id LIMIT 1) AS file,
           (SELECT json_agg(m.user_id) FROM chat_members m JOIN users p ON p.id = m.user_id
             WHERE m.room_id = r.id AND m.left_at IS NULL AND NOT m.muted AND m.user_id <> ${me.userId}::uuid
               AND m.last_read_seq < x.seq AND (x.kind = 'text' OR m.joined_seq = x.seq) AND ${teamMember("p")}) AS people
    FROM chat_rooms r
    JOIN chat_messages x ON x.room_id = r.id AND x.sender_id = ${me.userId}::uuid AND x.deleted_at IS NULL
     AND x.seq = ${seq ?? sql`(SELECT max(s.seq) FROM chat_messages s WHERE s.room_id = r.id AND s.kind = 'system' AND s.sender_id = ${me.userId}::uuid)`}
    LEFT JOIN users u ON u.id = x.sender_id
    WHERE r.id = ${roomId}::uuid AND r.tenant_id = ${me.tenantId}::uuid`);
  const people = (x?.people as string[] | null) ?? [];
  if (!x || !people.length) return null;
  const kind = x.room_kind as "direct" | "group";
  const last = { kind: x.kind as "text" | "system", mine: false, sender: str(x.sender), body: str(x.body), deleted: false, files: Number(x.files), fileName: str(x.file) };
  return { title: kind === "group" ? str(x.room) ?? "Group" : last.sender ?? "New message", body: previewText(last, kind), people };
}

/** May I write here? Asked before files are stored, and again as the message is saved. */
export async function assertCanWrite(tx: Tx, me: Me, roomId: string): Promise<void> {
  const room = await membership(tx, me, roomId);
  if (room.kind === "direct" && !(await membersOf(tx, me, roomId)).some((m) => m.id !== me.userId && m.active)) {
    throw fail(400, "This person is not on team chat any more.");
  }
}

export type StoredFile = { name: string; type: string; size: number; key: string };

/** Saves a message. `isNew: false` = this very message was saved before (a retry): its files are not needed again. */
export async function sendMessage(
  tx: Tx, me: Me, roomId: string,
  m: { body: string; replyToId: string | null; clientKey: string | null; files: StoredFile[] },
): Promise<{ seq: number; isNew: boolean }> {
  await lockRoom(tx, me, roomId);
  await assertCanWrite(tx, me, roomId);
  if (m.clientKey) {
    const [had] = await rows(tx, sql`SELECT seq FROM chat_messages WHERE room_id = ${roomId}::uuid AND sender_id = ${me.userId}::uuid AND client_key = ${m.clientKey}`);
    if (had) return { seq: Number(had.seq), isNew: false };
  }
  let replyToId: string | null = null;
  if (m.replyToId) {
    const [q] = await rows(tx, sql`SELECT id FROM chat_messages WHERE id = ${m.replyToId}::uuid AND room_id = ${roomId}::uuid AND kind = 'text'`);
    replyToId = q ? String(q.id) : null;
  }
  const { id, seq } = await insertMessage(tx, me, roomId, { kind: "text", body: m.body || null, replyToId, clientKey: m.clientKey });
  for (const f of m.files) {
    await tx.execute(sql`
      INSERT INTO chat_files (tenant_id, message_id, file_name, content_type, size_bytes, storage_key, created_at)
      VALUES (${me.tenantId}::uuid, ${id}::uuid, ${f.name}, ${f.type}, ${f.size}, ${f.key}, clock_timestamp())`);
  }
  return { seq, isNew: true };
}

/** Takes back one's own message for everyone. Returns the stored files to remove. */
export async function deleteMessage(tx: Tx, me: Me, roomId: string, messageId: string): Promise<string[]> {
  await lockRoom(tx, me, roomId);
  const [m] = await rows(tx, sql`SELECT sender_id, kind, deleted_at FROM chat_messages WHERE id = ${messageId}::uuid AND room_id = ${roomId}::uuid AND tenant_id = ${me.tenantId}::uuid`);
  if (!m || m.kind !== "text") throw fail(404, "Message not found.");
  if (m.sender_id !== me.userId) throw fail(403, "You can delete only your own messages.");
  if (m.deleted_at) return [];
  const rev = await nextRev(tx, me, roomId);
  await tx.execute(sql`UPDATE chat_messages SET body = NULL, deleted_at = now(), rev = ${rev} WHERE id = ${messageId}::uuid`);
  return (await rows(tx, sql`DELETE FROM chat_files WHERE message_id = ${messageId}::uuid RETURNING storage_key`)).map((f) => String(f.storage_key));
}

export async function getFile(tx: Tx, me: Me, fileId: string): Promise<StoredFile> {
  const [f] = await rows(tx, sql`
    SELECT f.file_name, f.content_type, f.size_bytes, f.storage_key FROM chat_files f
    JOIN chat_messages x ON x.id = f.message_id AND x.deleted_at IS NULL
    JOIN chat_members m ON m.room_id = x.room_id AND m.user_id = ${me.userId}::uuid AND m.left_at IS NULL
    WHERE f.id = ${fileId}::uuid AND f.tenant_id = ${me.tenantId}::uuid`);
  if (!f) throw fail(404, "File not found.");
  return { name: String(f.file_name), type: String(f.content_type), size: Number(f.size_bytes), key: String(f.storage_key) };
}
