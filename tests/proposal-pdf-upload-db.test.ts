/**
 * Uploading a proposal PDF and emailing it, through the real routes and
 * database: the mail must carry the very bytes that were uploaded, the file is
 * filed on the client's Documents, and a firm without the switch gets a 404.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";

const TEST_DB = process.env.TEST_DATABASE_URL;
const session = { userId: "", tenantId: "", name: "Owner", branchId: null as string | null, roles: ["owner"], permissions: null as string[] | null };
const flags: Record<string, boolean> = {};
const sent: Array<{ recipient: string; attachments?: Array<{ filename: string; content: Buffer }>; inlineHtml?: string }> = [];
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => ({ ...session }) }));
vi.mock("@/lib/auth/license", async (orig) => ({
  ...(await orig<object>()),
  assertActiveLicense: async () => {},
  loadTenantLicense: async () => ({ featureFlags: { ...flags }, isRestricted: false }),
}));
vi.mock("@/lib/comms/adapters/resend", () => ({
  emailAdapter: { send: async (m: (typeof sent)[number]) => { sent.push(m); return { externalId: "dev_1", status: "sent" }; } },
}));

type Row = Record<string, unknown>;
describe.skipIf(!TEST_DB)("uploaded proposal PDF — database", () => {
  const tenant = randomUUID();
  const owner = randomUUID();
  const client = randomUUID();
  const bytes = Buffer.from("%PDF-1.7\nthe firm's own proposal");
  let withSystem: typeof import("@/db/client").withSystem;
  let sql: typeof import("drizzle-orm").sql;
  const q = async (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem(async (tx) => (await tx.execute(t)).rows as Row[]);

  const upload = async (file: Buffer = bytes) => {
    const form = new FormData();
    form.set("file", new File([new Uint8Array(file)], "Retirement plan.pdf", { type: "application/pdf" }));
    form.set("investorId", client);
    form.set("title", "Retirement plan");
    form.set("totalInvestment", "");
    form.set("suitabilityNote", "Matches the client's ten-year horizon.");
    const { POST } = await import("@/app/api/proposals/upload/route");
    const res = await POST(new NextRequest("http://t.in/api/proposals/upload", { method: "POST", body: form }));
    return { status: res.status, body: (await res.json()) as Row };
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    process.env.RESEND_API_KEY ||= "test-key";
    ({ withSystem } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    Object.assign(session, { userId: owner, tenantId: tenant });
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Pdf', 'Pdf', ${"ARN-PD-" + tenant.slice(0, 6)})`);
    await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${owner}::uuid, ${tenant}::uuid, ${"pdf-" + owner.slice(0, 8) + "@t.in"}, 'Owner', ARRAY['owner']::text[], 'active')`);
    await q(sql`INSERT INTO investors (id, tenant_id, name, email, rm_id) VALUES (${client}::uuid, ${tenant}::uuid, 'Asha Patel', 'asha@example.com', ${owner}::uuid)`);
  });

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of ["events_outbox", "task_history", "tasks", "communications", "share_tokens", "compliance_documents", "proposals", "notifications", "audit_log", "client_history", "investors", "users"]) {
      await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    }
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("does not exist for a firm without the switch", async () => {
    delete flags.proposalPdfUpload;
    expect((await upload()).status).toBe(404);
  });

  it("refuses a file that is not a PDF", async () => {
    flags.proposalPdfUpload = true;
    const r = await upload(Buffer.from("not a pdf at all"));
    expect(r.status).toBe(400);
  });

  it("attaches the PDF to the client and emails those very bytes", async () => {
    flags.proposalPdfUpload = true;
    // Uploaded while the client had no email; it is added to the profile afterwards.
    await q(sql`UPDATE investors SET email = NULL WHERE id = ${client}::uuid`);
    const r = await upload();
    expect(r.status).toBe(201);
    const id = r.body.id as string;

    const [p] = await q(sql`SELECT status, investor_id, recipient_email, total_investment, uploaded_pdf FROM proposals WHERE id = ${id}::uuid`);
    expect(p).toMatchObject({ status: "draft", investor_id: client, recipient_email: null, total_investment: null });
    await q(sql`UPDATE investors SET email = 'asha@example.com' WHERE id = ${client}::uuid`);
    expect(p.uploaded_pdf).toMatchObject({ name: "Retirement plan.pdf", size: bytes.length });
    const docs = await q(sql`SELECT storage_key FROM compliance_documents WHERE related_entity_id = ${client}::uuid`);
    expect(docs).toHaveLength(1);
    expect(docs[0].storage_key).not.toBe((p.uploaded_pdf as { key: string }).key);

    const { POST } = await import("@/app/api/proposals/[id]/send/route");
    const res = await POST(
      new NextRequest(`http://t.in/api/proposals/${id}/send`, { method: "POST", body: JSON.stringify({ channel: "email" }) }),
      { params: Promise.resolve({ id }) },
    );
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].recipient).toBe("asha@example.com");
    expect(sent[0].attachments?.[0].filename).toBe("Retirement plan.pdf");
    expect(Buffer.from(sent[0].attachments![0].content).equals(bytes)).toBe(true);
    expect(sent[0].inlineHtml).toContain("attached as a PDF.");
    expect((await q(sql`SELECT status, recipient_email FROM proposals WHERE id = ${id}::uuid`))[0])
      .toMatchObject({ status: "sent", recipient_email: "asha@example.com" });

    // The download is the same file, and it cannot be revised in the builder.
    const pdf = await (await import("@/app/api/proposals/[id]/pdf/route")).GET(
      new NextRequest(`http://t.in/api/proposals/${id}/pdf`), { params: Promise.resolve({ id }) },
    );
    expect(Buffer.from(await pdf.arrayBuffer()).equals(bytes)).toBe(true);
    const revise = await (await import("@/app/api/proposals/[id]/revise/route")).POST(
      new NextRequest(`http://t.in/api/proposals/${id}/revise`, { method: "POST" }), { params: Promise.resolve({ id }) },
    );
    expect(revise.status).toBe(409);
  });
});
