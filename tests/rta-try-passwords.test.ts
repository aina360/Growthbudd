/**
 * Refused files and passwords the firm no longer lists (2026-12-02, Attitude Financial: 86 refused files).
 *
 *  - Removing a password RETIRES it: it leaves the list but is still tried, last, on a file nothing else opens.
 *    A full list pushes out its OLDEST (retired), never the one just typed — it used to cut the new one off the end.
 *  - "Try a list of passwords on all refused files": typed passwords are tried together with the saved and the
 *    retired ones; every file that opens is queued; a typed password that opened something is kept; the person
 *    is told in the bell; a file nothing opens stays refused.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js";

const added: Array<{ name: string; data: any }> = [];
vi.mock("@/workers/queues", () => ({
  RTA_BACKGROUND_PRIORITY: 100,
  Q: { rtaImport: () => ({ add: async (name: string, data: any) => { added.push({ name, data }); } }) },
}));

const TEST_DB = process.env.TEST_DATABASE_URL;
const TEXT = "a|b\n1|2\n".repeat(20);

async function aesZip(password: string): Promise<Uint8Array> {
  const w = new ZipWriter(new BlobWriter("application/zip"), { password, useWebWorkers: false });
  await w.add("WBR2.txt", new TextReader(TEXT));
  return new Uint8Array(await (await w.close()).arrayBuffer());
}

describe.skipIf(!TEST_DB)("retired passwords and the refused-files run", () => {
  const tenant = randomUUID();
  const user = randomUUID();
  const ids = { retired: randomUUID(), typed: randomUUID(), unknown: randomUUID() };
  let withSystem: typeof import("@/db/client").withSystem;
  let sql: typeof import("drizzle-orm").sql;
  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!; process.env.APP_DATABASE_URL = ""; process.env.ALLOW_SYSTEM_TX = "1";
    process.env.ENCRYPTION_KEY ||= "0".repeat(64);
    delete process.env.AWS_ACCESS_KEY_ID; delete process.env.AWS_SECRET_ACCESS_KEY;
    ({ withSystem } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'TryPw', 'TryPw', ${"ARN-TP-" + tenant.slice(0, 6)})`);
    await q(sql`INSERT INTO users (id, tenant_id, email, name) VALUES (${user}::uuid, ${tenant}::uuid, ${"tp-" + tenant.slice(0, 8) + "@example.test"}, 'Owner')`);
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of ["notifications", "rta_file_imports", "tenant_integrations", "users"]) await q(sql.raw(`DELETE FROM ${t} WHERE tenant_id = '${tenant}'`)).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
    const { rmSync } = await import("node:fs");
    rmSync(`node-local/uploads/tenants/${tenant}`, { recursive: true, force: true });
  });

  it("removing a password retires it: out of the list, still tried last, and forgettable for good", async () => {
    const cfg = await import("@/lib/rta/mailback-config");
    await withSystem(async (tx) => {
      await cfg.saveMailbackPasswords(tx, tenant, { camsPasswords: [{ label: "A", password: "Alpha#1" }, { label: "B", password: "Beta#2" }] });
      await cfg.removeMailbackPasswordAt(tx, tenant, "cams", 0); // remove Alpha
      const pw = await cfg.getMailbackPasswords(tx, tenant);
      expect(cfg.listPasswordEntries(pw, "cams").map((e) => e.password)).toEqual(["Beta#2"]);
      expect(cfg.retiredEntries(pw, "cams").map((e) => e.password)).toEqual(["Alpha#1"]);
      // Current first, retired last — and a retired CAMS password is also tried on KFintech files.
      expect(cfg.passwordsToTry(pw, "cams")).toEqual(["Beta#2", "Alpha#1"]);
      expect(cfg.passwordsToTry(pw, "kfintech")).toEqual(["Beta#2", "Alpha#1"]);
      // Saving it again makes it current and takes it off the retired list.
      await cfg.appendMailbackPassword(tx, tenant, "cams", { label: "A again", password: "Alpha#1" });
      const again = await cfg.getMailbackPasswords(tx, tenant);
      expect(cfg.retiredEntries(again, "cams")).toHaveLength(0);
      expect(cfg.listPasswordEntries(again, "cams").map((e) => e.password)).toEqual(["Beta#2", "Alpha#1"]);
      // Forgetting for good is its own act.
      await cfg.removeMailbackPasswordAt(tx, tenant, "cams", 1);
      expect(await cfg.clearRetiredPasswords(tx, tenant, "cams")).toBe(1);
      const gone = await cfg.getMailbackPasswords(tx, tenant);
      expect(cfg.retiredEntries(gone, "cams")).toHaveLength(0);
      expect(cfg.passwordsToTry(gone, "cams")).toEqual(["Beta#2"]);
    });
  });

  it("a full list keeps the NEWEST password and retires the oldest instead of dropping the new one", async () => {
    const cfg = await import("@/lib/rta/mailback-config");
    await withSystem(async (tx) => {
      await cfg.saveMailbackPasswords(tx, tenant, { kfintechPasswords: [] });
      for (let i = 1; i <= cfg.MAX_PASSWORD_ENTRIES + 2; i++) await cfg.appendMailbackPassword(tx, tenant, "kfintech", { label: `P${i}`, password: `pw-${i}` });
      const pw = await cfg.getMailbackPasswords(tx, tenant);
      const current = cfg.listPasswordEntries(pw, "kfintech").map((e) => e.password);
      expect(current).toHaveLength(cfg.MAX_PASSWORD_ENTRIES);
      expect(current[current.length - 1]).toBe(`pw-${cfg.MAX_PASSWORD_ENTRIES + 2}`); // the newest is kept
      expect(current).not.toContain("pw-1");
      expect(cfg.retiredEntries(pw, "kfintech").map((e) => e.password).sort()).toEqual(["pw-1", "pw-2"]); // the oldest are retired, not lost
      expect(cfg.passwordsToTry(pw, "kfintech")).toContain("pw-1");
      await cfg.saveMailbackPasswords(tx, tenant, { kfintechPasswords: [] });
      await cfg.clearRetiredPasswords(tx, tenant, "kfintech");
    });
  });

  it("tries retired + typed passwords on every refused file, keeps the one that opened a file, notifies, and leaves the rest refused", async () => {
    const cfg = await import("@/lib/rta/mailback-config");
    const { putObject } = await import("@/lib/storage/s3");
    // The firm once had "Old#Retired" and removed it; "Typed#New" is only in the person's memory; "Nobody#Knows" is in neither.
    await withSystem(async (tx) => {
      await cfg.saveMailbackPasswords(tx, tenant, { camsPasswords: [{ label: "Old", password: "Old#Retired" }, { label: "Current", password: "Current#1" }] });
      await cfg.removeMailbackPasswordAt(tx, tenant, "cams", 0);
    });
    const files: Array<[string, string, string]> = [
      [ids.retired, "retired.zip", "Old#Retired"],
      [ids.typed, "typed.zip", "Typed#New"],
      [ids.unknown, "unknown.zip", "Nobody#Knows"],
    ];
    for (const [id, name, pw] of files) {
      const key = `tenants/${tenant}/rta/${name}`;
      await putObject(key, Buffer.from(await aesZip(pw)), "application/zip");
      await q(sql`INSERT INTO rta_file_imports (id, tenant_id, source, kind, period_start, period_end, file_name, file_key, status, remarks)
                  VALUES (${id}::uuid, ${tenant}::uuid, 'cams', 'daily_transaction_feed', current_date, current_date, ${name}, ${key}, 'rejected', 'Not opened')`);
    }

    const { runRejectedRescanJob } = await import("@/workers/rta-import-worker");
    added.length = 0;
    const r = await runRejectedRescanJob({ mode: "rescan", tenantId: tenant, source: "cams", extraPasswords: ["Typed#New", "Wrong#Guess"], keep: true, notifyUserId: user });
    expect(r).toMatchObject({ requeued: 2, stillLocked: 1, scanned: 3, opened: 1 });

    const st = Object.fromEntries(((await q(sql`SELECT id, status FROM rta_file_imports WHERE tenant_id = ${tenant}::uuid`)).rows as any[]).map((x) => [x.id, x.status]));
    expect(st[ids.retired]).toBe("uploaded"); // the retired password opened it — nobody had to type it
    expect(st[ids.typed]).toBe("uploaded");
    expect(st[ids.unknown]).toBe("rejected");

    // The typed password that opened a file is kept; the wrong guess is not; nothing else changed.
    const pw = await withSystem((tx) => cfg.getMailbackPasswords(tx, tenant));
    const kept = cfg.listPasswordEntries(pw, "cams").map((e) => e.password);
    expect(kept).toContain("Typed#New");
    expect(kept).not.toContain("Wrong#Guess");

    // The person is told how it went — and the message never contains a password.
    const n = (await q(sql`SELECT title, body, kind FROM notifications WHERE tenant_id = ${tenant}::uuid AND user_id = ${user}::uuid`)).rows as any[];
    expect(n).toHaveLength(1);
    expect(n[0].kind).toBe("rta.try_passwords");
    expect(n[0].title).toMatch(/2 refused files opened/);
    expect(`${n[0].title} ${n[0].body}`).not.toMatch(/Typed#New|Old#Retired|Wrong#Guess|Nobody#Knows/);
  });

  it("an upload with several typed passwords opens with the right one and keeps only that one (the bulk uploader)", async () => {
    const cfg = await import("@/lib/rta/mailback-config");
    const { putObject } = await import("@/lib/storage/s3");
    const { runRtaImportJob } = await import("@/workers/rta-import-worker");
    const id = randomUUID();
    const key = `tenants/${tenant}/rta/bulk.zip`;
    await putObject(key, Buffer.from(await aesZip("Right#Two")), "application/zip");
    await q(sql`INSERT INTO rta_file_imports (id, tenant_id, source, kind, period_start, period_end, file_name, file_key, status)
                VALUES (${id}::uuid, ${tenant}::uuid, 'cams', 'daily_transaction_feed', current_date, current_date, 'bulk.zip', ${key}, 'uploaded')`);
    await runRtaImportJob({
      importId: id, tenantId: tenant, source: "cams", kind: "daily_transaction_feed", key, filename: "bulk.zip",
      passwords: [], typedPasswords: ["Wrong#One", "Right#Two", "Wrong#Three"], rememberPassword: true, userId: user, roles: [],
    } as any);
    const pw = await withSystem((tx) => cfg.getMailbackPasswords(tx, tenant));
    const all = cfg.listPasswordEntries(pw, "cams").map((e) => e.password);
    expect(all).toContain("Right#Two");
    expect(all).not.toContain("Wrong#One");
    expect(all).not.toContain("Wrong#Three");
    // The file was opened (it is not a password refusal), whatever the parser then made of its contents.
    const st = ((await q(sql`SELECT status, remarks FROM rta_file_imports WHERE id = ${id}::uuid`)).rows[0] as any);
    expect(st.status).not.toBe("rejected");
  });

  it("an upload whose typed passwords are all wrong is refused, and none is kept", async () => {
    const cfg = await import("@/lib/rta/mailback-config");
    const { putObject } = await import("@/lib/storage/s3");
    const { runRtaImportJob } = await import("@/workers/rta-import-worker");
    const id = randomUUID();
    const key = `tenants/${tenant}/rta/bulk2.zip`;
    await putObject(key, Buffer.from(await aesZip("Different#Pw")), "application/zip");
    await q(sql`INSERT INTO rta_file_imports (id, tenant_id, source, kind, period_start, period_end, file_name, file_key, status)
                VALUES (${id}::uuid, ${tenant}::uuid, 'cams', 'daily_transaction_feed', current_date, current_date, 'bulk2.zip', ${key}, 'uploaded')`);
    const before = cfg.listPasswordEntries(await withSystem((tx) => cfg.getMailbackPasswords(tx, tenant)), "cams").length;
    await runRtaImportJob({
      importId: id, tenantId: tenant, source: "cams", kind: "daily_transaction_feed", key, filename: "bulk2.zip",
      passwords: [], typedPasswords: ["Nope#1", "Nope#2"], rememberPassword: true, userId: user, roles: [],
    } as any);
    const st = ((await q(sql`SELECT status FROM rta_file_imports WHERE id = ${id}::uuid`)).rows[0] as any);
    expect(st.status).toBe("rejected");
    const after = cfg.listPasswordEntries(await withSystem((tx) => cfg.getMailbackPasswords(tx, tenant)), "cams").length;
    expect(after).toBe(before);
  });

  it("without typed passwords nothing is kept and nobody is notified (the nightly sweep)", async () => {
    const { runRejectedRescanJob } = await import("@/workers/rta-import-worker");
    await q(sql`UPDATE rta_file_imports SET status = 'rejected' WHERE id = ${ids.typed}::uuid`);
    await q(sql`DELETE FROM notifications WHERE tenant_id = ${tenant}::uuid`);
    const r = await runRejectedRescanJob({ mode: "rescan", tenantId: tenant, source: "cams" });
    // "Typed#New" is a saved password now (kept above), so the sweep opens it by itself.
    expect(r.requeued).toBeGreaterThanOrEqual(1);
    expect(((await q(sql`SELECT count(*)::int AS n FROM notifications WHERE tenant_id = ${tenant}::uuid`)).rows[0] as any).n).toBe(0);
  });
});
