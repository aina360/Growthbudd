/**
 * Team Chat against the database: who can read a chat, groups and their admins,
 * unread counts, retries, taking a message back, and that no message is missed
 * when several people write at once.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureStarterPackage } from "./helpers/starter-package";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("team chat against the database", () => {
  const tenant = crypto.randomUUID();
  const other = crypto.randomUUID();
  const [owner, asha, bimal, chetan, left, client, outsider] = Array.from({ length: 7 }, () => crypto.randomUUID());
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  let chat: typeof import("@/lib/chat/service");

  type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];
  type Me = { tenantId: string; userId: string };
  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));
  const as = <T>(userId: string, fn: (tx: Tx, me: Me) => Promise<T>, t = tenant) => withTenant(t, (tx) => fn(tx, { tenantId: t, userId }), { userId });
  const file = (name: string) => ({ name, type: "application/pdf", size: 12, key: `k/${name}` });
  const send = (userId: string, room: string, body: string, o: { replyToId?: string; clientKey?: string; files?: ReturnType<typeof file>[] } = {}) =>
    as(userId, (tx, me) => chat.sendMessage(tx, me, room, { body, replyToId: o.replyToId ?? null, clientKey: o.clientKey ?? null, files: o.files ?? [] }));
  const read = (userId: string, room: string, at: { before?: number; after?: number } = {}) => as(userId, (tx, me) => chat.readMessages(tx, me, room, at));
  const rooms = (userId: string) => as(userId, (tx, me) => chat.listRooms(tx, me));
  const room = async (userId: string, id: string) => (await rooms(userId)).find((r) => r.id === id);
  const direct = (a: string, b: string) => as(a, (tx, me) => chat.openDirect(tx, me, b));
  const group = (name: string, by: string, people: string[]) => as(by, (tx, me) => chat.createGroup(tx, me, name, people));
  const change = (userId: string, id: string, c: import("@/lib/chat/rules").RoomChange) => as(userId, (tx, me) => chat.changeRoom(tx, me, id, c));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    chat = await import("@/lib/chat/service");
    await ensureStarterPackage(q, sql);
    for (const t of [tenant, other]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Chat Firm', 'Chat Firm', ${"ARN-CH-" + t.slice(0, 8)})`);
    }
    const team: Array<[string, string, string, string, string]> = [
      [owner, tenant, "Owner", "owner", "active"], [asha, tenant, "Asha", "rm", "active"], [bimal, tenant, "Bimal", "ops", "active"],
      [chetan, tenant, "Chetan", "rm", "active"], [left, tenant, "Leela", "rm", "offboarded"], [client, tenant, "Client", "investor", "active"],
      [outsider, other, "Outsider", "owner", "active"],
    ];
    for (const [id, t, name, role, status] of team) {
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${t}::uuid, ${id + "@chat.test"}, ${name}, ARRAY[${role}]::text[], ${status})`);
    }
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of [tenant, other]) {
      await q(sql`DELETE FROM chat_rooms WHERE tenant_id = ${t}::uuid`);
      await q(sql`DELETE FROM users WHERE tenant_id = ${t}::uuid`);
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`);
    }
  });

  it("lists the team: not me, not clients, not people who left, not another firm", async () => {
    expect((await as(asha, (tx, me) => chat.listPeople(tx, me))).map((p) => p.name)).toEqual(["Bimal", "Chetan", "Owner"]);
  });

  it("keeps one chat per pair, hidden from the other until something is written", async () => {
    const [a, b] = await Promise.all([direct(asha, bimal), direct(bimal, asha)]);
    expect(a).toBe(b);
    expect(await rooms(bimal)).toEqual([]);
    await send(asha, a, "Hi");
    expect(await room(bimal, a)).toMatchObject({ name: "Asha", unread: 1, open: true, last: { body: "Hi", mine: false } });
    expect(await room(asha, a)).toMatchObject({ name: "Bimal", unread: 0 });
  });

  it("opens a chat to nobody outside it, the owner included", async () => {
    const id = await direct(asha, bimal);
    await send(asha, id, "Private", { files: [file("a.pdf")] });
    const fileId = (await read(asha, id)).messages.at(-1)!.files[0].id;
    const msgId = (await read(asha, id)).messages.at(-1)!.id;
    for (const who of [owner, chetan]) {
      await expect(read(who, id)).rejects.toMatchObject({ status: 404 });
      await expect(send(who, id, "x")).rejects.toMatchObject({ status: 404 });
      await expect(as(who, (tx, me) => chat.getRoom(tx, me, id))).rejects.toMatchObject({ status: 404 });
      await expect(as(who, (tx, me) => chat.getFile(tx, me, fileId))).rejects.toMatchObject({ status: 404 });
      await expect(as(who, (tx, me) => chat.deleteMessage(tx, me, id, msgId))).rejects.toMatchObject({ status: 404 });
      await expect(as(who, (tx, me) => chat.markRead(tx, me, id, 1))).rejects.toMatchObject({ status: 404 });
      expect(await room(who, id)).toBeUndefined();
    }
    await expect(as(outsider, (tx, me) => chat.readMessages(tx, me, id, {}), other)).rejects.toMatchObject({ status: 404 });
    // Someone of another firm claiming this member's id still sees nothing.
    await expect(as(asha, (tx, me) => chat.readMessages(tx, me, id, {}), other)).rejects.toMatchObject({ status: 404 });
    expect(await as(bimal, (tx, me) => chat.getFile(tx, me, fileId))).toMatchObject({ name: "a.pdf", key: "k/a.pdf" });
  });

  it("refuses people who left, clients and other firms", async () => {
    for (const who of [left, client, outsider, asha]) await expect(direct(asha, who)).rejects.toMatchObject({ status: 400 });
    await expect(group("G", asha, [bimal, left])).rejects.toMatchObject({ status: 400 });
  });

  it("leaves out someone the owner took chat away from, until it is given back", async () => {
    const id = await direct(asha, bimal);
    await q(sql`UPDATE users SET permissions = '["lead.view.assigned"]'::jsonb WHERE id = ${bimal}::uuid`);
    expect((await as(asha, (tx, me) => chat.listPeople(tx, me))).map((p) => p.name)).not.toContain("Bimal");
    await expect(direct(asha, bimal)).rejects.toMatchObject({ status: 400 });
    await expect(send(asha, id, "Hi")).rejects.toMatchObject({ status: 400 });
    await q(sql`UPDATE users SET permissions = '["lead.view.assigned", "chat.use"]'::jsonb WHERE id = ${bimal}::uuid`);
    expect((await as(asha, (tx, me) => chat.listPeople(tx, me))).map((p) => p.name)).toContain("Bimal");
    await q(sql`UPDATE users SET permissions = '[]'::jsonb WHERE id = ${bimal}::uuid`);
    await send(asha, id, "Hi");
  });

  it("counts being added as one unread, and later lines about others as none", async () => {
    const id = await group("Ops", asha, [bimal, asha]);
    expect(await room(bimal, id)).toMatchObject({ name: "Ops", members: 2, unread: 1 });
    expect(await room(asha, id)).toMatchObject({ unread: 0 });
    await as(bimal, (tx, me) => chat.markRead(tx, me, id, 99));
    await change(asha, id, { action: "add", userIds: [chetan] });
    expect((await room(bimal, id))!.unread).toBe(0);
    expect((await room(chetan, id))!.unread).toBe(1);
    await send(asha, id, "Hello all");
    expect((await room(bimal, id))!.unread).toBe(1);
    expect((await read(chetan, id)).messages.map((m) => m.body)).toEqual(["Asha created the group and added Bimal", "Asha added Chetan", "Hello all"]);
  });

  it("lets only admins run a group, and never leaves it without one", async () => {
    const id = await group("Admins", asha, [bimal, chetan]);
    await expect(change(bimal, id, { action: "rename", name: "Mine" })).rejects.toMatchObject({ status: 403 });
    await expect(change(bimal, id, { action: "remove", userId: chetan })).rejects.toMatchObject({ status: 403 });
    await expect(change(asha, id, { action: "admin", userId: asha, isAdmin: false })).rejects.toMatchObject({ status: 400 });
    await change(asha, id, { action: "rename", name: "Renamed" });
    await change(asha, id, { action: "leave" });
    expect(await room(asha, id)).toBeUndefined();
    await expect(read(asha, id)).rejects.toMatchObject({ status: 404 });
    const now = await as(bimal, (tx, me) => chat.getRoom(tx, me, id));
    expect(now.name).toBe("Renamed");
    expect(now.members.filter((m) => m.isAdmin)).toHaveLength(1);
    const admin = now.members.find((m) => m.isAdmin)!.id;
    const plain = admin === bimal ? chetan : bimal;
    await change(admin, id, { action: "remove", userId: plain });
    await expect(send(plain, id, "x")).rejects.toMatchObject({ status: 404 });
    await change(admin, id, { action: "add", userIds: [plain, asha] });
    expect((await room(asha, id))!.unread).toBe(1);
  });

  it("does not let a one-to-one chat be changed like a group", async () => {
    const id = await direct(asha, chetan);
    await expect(change(asha, id, { action: "add", userIds: [bimal] })).rejects.toMatchObject({ status: 400 });
    await expect(change(asha, id, { action: "leave" })).rejects.toMatchObject({ status: 400 });
    await change(asha, id, { action: "mute", muted: true });
  });

  it("saves a retried message once", async () => {
    const id = await direct(owner, chetan);
    const a = await send(owner, id, "Once", { clientKey: "k1" });
    const b = await send(owner, id, "Once", { clientKey: "k1" });
    expect([a.isNew, b.isNew, a.seq === b.seq]).toEqual([true, false, true]);
    expect((await read(chetan, id)).messages).toHaveLength(1);
    expect((await read(chetan, id)).messages[0].clientKey).toBeNull();
    expect((await read(owner, id)).messages[0].clientKey).toBe("k1");
  });

  it("takes a message back for everyone, with its files and in replies", async () => {
    const id = await direct(owner, bimal);
    await send(owner, id, "Wrong", { files: [file("x.pdf"), file("y.pdf")] });
    const m = (await read(bimal, id)).messages[0];
    expect(m.files.map((x) => x.name)).toEqual(["x.pdf", "y.pdf"]);
    await send(bimal, id, "What?", { replyToId: m.id });
    const upTo = Math.max(...(await read(bimal, id)).messages.map((x) => x.rev));
    await expect(as(bimal, (tx, me) => chat.deleteMessage(tx, me, id, m.id))).rejects.toMatchObject({ status: 403 });
    expect(await as(owner, (tx, me) => chat.deleteMessage(tx, me, id, m.id))).toEqual(["k/x.pdf", "k/y.pdf"]);
    const since = await read(bimal, id, { after: upTo });
    expect(since.messages).toMatchObject([{ id: m.id, deleted: true, body: null, files: [] }]);
    expect((await read(bimal, id)).messages[1].replyTo).toMatchObject({ sender: "Owner", text: "Message deleted" });
    await expect(as(bimal, (tx, me) => chat.getFile(tx, me, m.files[0].id))).rejects.toMatchObject({ status: 404 });
  });

  it("ignores a reply to a message of another chat", async () => {
    const a = await direct(asha, owner);
    const b = await direct(asha, bimal);
    await send(asha, a, "Salary note");
    const secret = (await read(asha, a)).messages[0].id;
    await send(bimal, b, "peek", { replyToId: secret });
    expect((await read(bimal, b)).messages.at(-1)!.replyTo).toBeNull();
  });

  it("numbers messages without a gap when several people write at once, and pages back", async () => {
    const id = await group("Busy", asha, [bimal, chetan, owner]);
    await Promise.all(Array.from({ length: 50 }, (_, i) => send([asha, bimal, chetan, owner][i % 4], id, `n${i}`)));
    const last = await read(asha, id);
    expect(last.messages).toHaveLength(40);
    expect(last.more).toBe(true);
    const first = await read(asha, id, { before: last.messages[0].seq });
    expect([...first.messages, ...last.messages].map((m) => m.seq)).toEqual(Array.from({ length: 51 }, (_, i) => i + 1));
    expect(first.more).toBe(false);
    expect((await read(asha, id, { after: 0 })).messages).toHaveLength(51);
  }, 30_000);

  it("can be read but not written to once the other person has left", async () => {
    const id = await direct(chetan, bimal);
    await send(chetan, id, "Bye");
    await q(sql`UPDATE users SET status = 'offboarded' WHERE id = ${chetan}::uuid`);
    expect((await room(bimal, id))!.open).toBe(false);
    expect((await read(bimal, id)).messages).toHaveLength(1);
    await expect(send(bimal, id, "Hello?")).rejects.toMatchObject({ status: 400 });
    await q(sql`UPDATE users SET status = 'active' WHERE id = ${chetan}::uuid`);
  });

  it("names who a phone should buzz for: not the writer, not who has read it, muted it or left", async () => {
    const news = (by: string, id: string, seq?: number) => as(by, (tx, me) => chat.newsFor(tx, me, id, seq));
    const id = await group("Phones", owner, [asha, bimal]);
    expect(await news(owner, id)).toEqual({ title: "Phones", body: expect.stringContaining("created the group"), people: expect.arrayContaining([asha, bimal]) });
    const { seq } = await send(asha, id, "Call the client");
    expect(await news(asha, id, seq)).toMatchObject({ title: "Phones", body: "Asha: Call the client" });
    expect((await news(asha, id, seq))!.people.sort()).toEqual([owner, bimal].sort());
    await as(owner, (tx, me) => chat.markRead(tx, me, id, seq));
    expect((await news(asha, id, seq))!.people).toEqual([bimal]);
    await change(bimal, id, { action: "mute", muted: true });
    expect(await news(asha, id, seq)).toBeNull();
    // Only the one who was added hears of it.
    await change(owner, id, { action: "add", userIds: [chetan] });
    expect((await news(owner, id))!.people).toEqual([chetan]);
    // Someone else's message is not mine to announce.
    expect(await news(owner, id, seq)).toBeNull();
    const one = await direct(asha, bimal);
    const f = await send(asha, one, "", { files: [file("Plan.pdf")] });
    expect(await news(asha, one, f.seq)).toEqual({ title: "Asha", body: "Plan.pdf", people: [bimal] });
  });
});
