import { describe, it, expect, afterAll } from "vitest";
import { sql } from "drizzle-orm";

const TEST_DB = process.env.TEST_DATABASE_URL;

// The "Files received by mail" page: every attachment or link the poller looked at, one row each, with what
// became of it — and the filters / counts agree with the list.
describe.skipIf(!TEST_DB)("loadReceivedMail", () => {
  const tag = `rm${Math.random().toString(36).slice(2, 8)}`;
  let tenantId = "";

  afterAll(async () => {
    const { withSystem } = await import("@/db/client");
    await withSystem(async (tx) => {
      await tx.execute(sql`DELETE FROM rta_inbound_messages WHERE tenant_id = ${tenantId}::uuid`);
      await tx.execute(sql`DELETE FROM tenants WHERE id = ${tenantId}::uuid`);
    });
  });

  it("lists every file, tells imported from not, and keeps counts, filters and pages consistent", async () => {
    const { withSystem, withTenant } = await import("@/db/client");
    const { loadReceivedMail, RECEIVED_PAGE_SIZE } = await import("@/lib/rta/received-mail");

    tenantId = await withSystem(async (tx) => {
      const t = await tx.execute(sql`INSERT INTO tenants (legal_name, display_name, arn) VALUES (${tag}, ${tag}, ${"ARN-" + tag}) RETURNING id`);
      return (t.rows[0] as { id: string }).id;
    });

    const mail = (opts: { from: string; subject: string; outcome: string; atts: unknown[]; reason?: string; ageDays?: number }) =>
      sql`INSERT INTO rta_inbound_messages (tenant_id, from_address, subject, received_at, created_at, outcome, reason, attachment_count, attachments)
          VALUES (${tenantId}::uuid, ${opts.from}, ${opts.subject}, now() - make_interval(days => ${opts.ageDays ?? 1}::int),
                  now() - make_interval(days => ${opts.ageDays ?? 1}::int), ${opts.outcome}, ${opts.reason ?? null},
                  ${(opts.atts as unknown[]).length}, ${JSON.stringify(opts.atts)}::jsonb)`;

    await withSystem(async (tx) => {
      await tx.execute(mail({ from: "mailback@camsonline.com", subject: "WBR49", outcome: "imported",
        atts: [{ filename: "a.zip", size: 1, source: "cams", kind: "monthly_sip_book", outcome: "queued", importId: "11111111-1111-1111-1111-111111111111" }] }));
      await tx.execute(mail({ from: "mailback@camsonline.com", subject: "WBR49 again", outcome: "duplicate",
        atts: [{ filename: "b.zip", size: 1, source: "cams", kind: "monthly_sip_book", outcome: "duplicate", reason: "Same file already being imported" }] }));
      await tx.execute(mail({ from: "noreply@kfintech.com", subject: "SIP Registration Report", outcome: "no_attachment",
        atts: [{ filename: "https://mfs.kfintech.com/mfs/", size: 0, source: null, kind: null, outcome: "error", reason: "the report link opens a portal page that requires a login" }] }));
      await tx.execute(mail({ from: "noreply@kfintech.com", subject: "Odd report", outcome: "no_attachment",
        atts: [{ filename: "X.zip", size: 5, source: null, kind: null, outcome: "unrecognised", reason: "Neither the file name nor the mail names a report code the CRM reads" }] }));
      await tx.execute(mail({ from: "mailback@camsonline.com", subject: "Report ready", outcome: "no_attachment", atts: [], reason: "Mail had no attachments" }));
      await tx.execute(mail({ from: "someone@gmail.com", subject: "Forwarding confirmation", outcome: "confirmation", atts: [] }));
      await tx.execute(mail({ from: "noreply@kfintech.com", subject: "Old", outcome: "no_attachment", ageDays: 60,
        atts: [{ filename: "old.zip", size: 1, source: "kfintech", kind: null, outcome: "unrecognised" }] }));
    });

    const run = (o: Partial<{ days: 7 | 14 | 30 | 90; show: "all" | "imported" | "not_imported"; source: "all" | "cams" | "kfintech"; page: number }> = {}) =>
      withTenant(tenantId, (tx) => loadReceivedMail(tx, { days: 30, show: "all", source: "all", page: 1, ...o }));

    const all = await run();
    // 5 rows in the window: imported, duplicate, link (error), unrecognised, mail with no file. The confirmation and the 60-day-old one are out.
    expect(all.counts).toEqual({ all: 5, imported: 2, notImported: 3 });
    expect(all.rows).toHaveLength(5);
    expect(all.rows.find((r) => r.filename === "a.zip")).toMatchObject({ state: "imported", source: "cams", importId: "11111111-1111-1111-1111-111111111111" });
    expect(all.rows.find((r) => r.filename === "b.zip")?.state).toBe("duplicate");
    expect(all.rows.find((r) => r.isLink)).toMatchObject({ state: "failed", source: "kfintech" });
    expect(all.rows.find((r) => r.filename === "X.zip")?.state).toBe("not_recognised");
    expect(all.rows.find((r) => r.filename === null)).toMatchObject({ state: "no_file", source: "cams" });
    expect(all.rows.some((r) => r.subject === "Forwarding confirmation")).toBe(false);

    // The filters agree with the counts.
    expect((await run({ show: "imported" })).rows).toHaveLength(2);
    expect((await run({ show: "not_imported" })).rows).toHaveLength(3);
    const kf = await run({ source: "kfintech" });
    expect(kf.counts).toEqual({ all: 2, imported: 0, notImported: 2 });
    expect((await run({ days: 90 })).counts.all).toBe(6);
    expect((await run({ days: 7 })).counts.all).toBe(5);

    // Paging: a request past the end lands on the last page, never an empty one.
    expect(RECEIVED_PAGE_SIZE).toBeGreaterThan(5);
    const far = await run({ page: 99 });
    expect(far.page).toBe(1);
    expect(far.rows).toHaveLength(5);
  });
});
