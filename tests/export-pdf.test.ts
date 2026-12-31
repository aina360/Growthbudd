/**
 * The PDF report offered on the Business Entries export (lib/export/pdf.ts):
 * how values read, how the fields are laid out, and — with a database — that
 * the report's extra columns run and the file is what the list shows.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { breakdownOf, columnWidths, PDF_MAX_ROWS, pdfValue, renderExportPdf, type ExportPdfInput } from "@/lib/export/pdf";

const sum = (a: number[]) => a.reduce((n, v) => n + v, 0);
const pages = async (pdf: Buffer) => (await PDFDocument.load(pdf)).getPageCount();
const input = (over: Partial<ExportPdfInput>): ExportPdfInput => ({
  title: "BUSINESS ENTRIES REPORT",
  firm: { name: "Test Firm", arn: "ARN-1", logoUrl: null, primaryColor: null, secondaryColor: null },
  subtitles: ["All business dates"],
  filters: [],
  columns: [{ label: "Client" }, { label: "Amount", kind: "money" }],
  rows: [["Meera Shah", 5000]],
  ...over,
});

describe("how a value reads in the report", () => {
  it("writes money in Indian figures, dates in words, and a blank as a dash", () => {
    expect(pdfValue(1250000.5, "money")).toBe("₹12,50,000.50");
    expect(pdfValue(-5000, "money")).toBe("-₹5,000");
    expect(pdfValue(5000, "money", false)).toBe("Rs 5,000");
    expect(pdfValue("2026-12-28", "date")).toBe("28 Dec 2026");
    expect(pdfValue("2026-12-28 14:35", "datetime")).toBe("28 Dec 2026, 14:35");
    expect(pdfValue(123.4567, "number")).toBe("123.4567");
    for (const blank of [null, undefined, ""]) expect(pdfValue(blank, "money")).toBe("—");
  });

  it("totals the amount by type, largest first, leaving out rows with none", () => {
    expect(breakdownOf([
      { label: "SIP", amount: 5000 }, { label: "Redemption", amount: 90000 }, { label: "SIP", amount: 2000 },
      { label: null, amount: "" }, { label: null, amount: 10 },
    ])).toEqual([
      { label: "Redemption", count: 1, amount: 90000 }, { label: "SIP", count: 2, amount: 7000 }, { label: "Others", count: 1, amount: 10 },
    ]);
  });
});

describe("the columns", () => {
  it("gives short columns what they want and shares the rest among the long ones", () => {
    const widths = columnWidths([40, 60, 60], [50, 300, 200], 400)!;
    expect(widths[0]).toBeCloseTo(50);
    expect(widths[1]).toBeGreaterThan(widths[2]);
    expect(sum(widths)).toBeCloseTo(400);
  });

  it("fills the page when everything fits, and gives up when the needs do not", () => {
    expect(sum(columnWidths([10, 10], [20, 30], 100)!)).toBeCloseTo(100);
    expect(columnWidths([60, 60], [60, 60], 100)).toBeNull();
  });
});

describe("the file", () => {
  it("is a PDF for a table, for no rows, and for more fields than fit side by side", async () => {
    expect((await renderExportPdf(input({}))).subarray(0, 5).toString()).toBe("%PDF-");
    expect(await pages(await renderExportPdf(input({ rows: [] })))).toBe(1);
    const columns = Array.from({ length: 35 }, (_, i) => ({ label: `Field number ${i + 1}` }));
    const rows = Array.from({ length: 6 }, () => columns.map((c) => `${c.label} value`));
    expect(await pages(await renderExportPdf(input({ columns, rows })))).toBeGreaterThan(1);
  });

  it("carries a note longer than a page over to the next, without stopping", async () => {
    const note = "asked to move this to a liquid fund first ".repeat(600);
    const pdf = await renderExportPdf(input({ columns: [{ label: "Client" }, { label: "Line notes" }], rows: [["Meera", note]] }));
    expect(await pages(pdf)).toBeGreaterThan(1);
  }, 30_000);

  it("holds a limit a web request can lay out", () => {
    expect(PDF_MAX_ROWS).toBe(2000);
  });
});

describe("which lists offer it, and what the heading says", () => {
  // The registry pulls in most of the app: slow to load when the whole suite runs.
  let registry: typeof import("@/lib/export/registry").EXPORT_MODULES;
  let describeEntries: typeof import("@/lib/export/modules/business").describeBusinessEntries;
  beforeAll(async () => {
    ({ EXPORT_MODULES: registry } = await import("@/lib/export/registry"));
    ({ describeBusinessEntries: describeEntries } = await import("@/lib/export/modules/business"));
  }, 120_000);

  it("only Business Entries, totalled on a column it really has", () => {
    expect(Object.values(registry).filter((m) => m.pdf).map((m) => m.key)).toEqual(["business-entries"]);
    const mod = registry["business-entries"];
    expect(mod.columns.map((c) => c.key)).toContain(mod.pdf!.breakdown!.amountKey);
    for (const key of Object.keys(mod.pdf!.sql ?? {})) expect(mod.columns.map((c) => c.key)).toContain(key);
  });

  it("names the period and the filters the file was made under", () => {
    expect(describeEntries(new URLSearchParams())).toEqual({ period: "All business dates", filters: [] });
    expect(describeEntries(new URLSearchParams("bd_from=2026-12-01&bd_to=2026-12-28&status=confirmed,emailed&q=shah&rm=x&status_x=1"))).toEqual({
      period: "Business date 01 Dec 2026 to 28 Dec 2026",
      filters: ['Search "shah"', "Status: Confirmed, Emailed", "Selected RM"],
    });
    expect(describeEntries(new URLSearchParams("from=2026-12-01&productType=mutual_fund&status=all")))
      .toEqual({ period: "Business date from 01 Dec 2026", filters: ["Product: Mutual Fund"] });
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("a Business Entries PDF from the database", () => {
  const tenant = randomUUID();
  const owner = randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let sql: typeof import("drizzle-orm").sql;
  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Pdf Firm', 'Pdf Firm', ${"ARN-PDF-" + tenant.slice(0, 8)})`);
    await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${owner}::uuid, ${tenant}::uuid, ${"pdf-" + owner.slice(0, 8) + "@t.in"}, 'Owner', ARRAY['owner']::text[], 'active')`);
    const entry = randomUUID();
    await q(sql`INSERT INTO business_entries (id, tenant_id, client_name, rm_id, business_date) VALUES (${entry}::uuid, ${tenant}::uuid, 'Meera Shah', ${owner}::uuid, '2026-12-01')`);
    for (const [scheme, type, amount] of [["Flexi Cap", "sip", 5000], ["Liquid", "lumpsum", 90000]]) {
      await q(sql`INSERT INTO business_entry_lines (id, tenant_id, entry_id, scheme_name, txn_type, amount) VALUES (${randomUUID()}::uuid, ${tenant}::uuid, ${entry}::uuid, ${scheme}, ${type}, ${amount})`);
    }
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const table of ["business_entry_lines", "business_entries", "audit_log", "users"]) {
      await q(sql.raw(`DELETE FROM ${table} WHERE tenant_id = '${tenant}'`)).catch(() => {});
    }
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("builds the report with its totals, and audits it as a PDF", async () => {
    const { runExport } = await import("@/lib/export/run");
    const { businessEntriesExport } = await import("@/lib/export/modules/business");
    const session = { tenantId: tenant, userId: owner, roles: ["owner"], name: "Owner", email: "o@t.in" } as any;
    const file = await runExport(session, businessEntriesExport, ["date", "client", "txn_type", "amount"], "pdf", new URLSearchParams());
    expect(file).toMatchObject({ rows: 2, contentType: "application/pdf" });
    expect(file.fileName).toMatch(/^business-entries-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(file.body.subarray(0, 5).toString()).toBe("%PDF-");
    const log = await q(sql`SELECT after->>'format' AS format FROM audit_log WHERE tenant_id = ${tenant}::uuid AND action = 'business-entries.export'`);
    expect(log.rows).toEqual([{ format: "pdf" }]);
  }, 60_000);
});
