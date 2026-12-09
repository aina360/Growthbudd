import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Promises the NDA makes about the code (clauses 4.7 and 8.2). If one of these
 * fails, the code changed under a signed agreement — fix the code, or publish a
 * new NDA version, never just this test.
 */
const src = (p: string) => readFileSync(p, "utf8");

describe("NDA clause 8.2 — a disconnected integration keeps no credential", () => {
  it("disconnecting a WhatsApp / SMS / email / mailbox integration erases its saved config", () => {
    const body = src("src/lib/comms/integrations.ts");
    const fn = body.slice(body.indexOf("export async function disableTenantIntegration"));
    expect(fn.slice(0, 900)).toMatch(/isActive: false, encryptedConfig: encrypt\("\{\}"\)/);
  });
  it("disconnecting Zoho erases the refresh token and the client secret", () => {
    const body = src("src/lib/integrations/zoho/credentials.ts");
    expect(body).toMatch(/clientSecret: "", refreshToken: undefined/);
  });
  it("disconnecting NSE MF Invest erases its secret and licence key", () => {
    expect(src("src/lib/kyc/credentials.ts")).toMatch(/apiSecret: "", licenseKey: ""/);
  });
});

describe("NDA clause 4.7 — AI calls apply the firm's switch and mask identifiers", () => {
  it("the provider's create() is the guarded one", () => {
    const body = src("src/lib/ai/provider.ts");
    expect(body).toMatch(/return \{ messages: \{ create: guardedCreate \} \}/);
    expect(body).toMatch(/aiEnabledFor\(tenantId\)/);
    expect(body).toMatch(/hideInRequest\(params, ps\)/);
  });
  it("the assistant's own tool loop checks the switch and masks the snapshot and every tool result", () => {
    const body = src("src/lib/ai/assistant/runner.ts");
    expect(body).toMatch(/aiEnabledFor\(opts\.ctx\.tenantId\)/);
    expect(body).toMatch(/registerFields\(snapshot, ps\)/);
    expect(body).toMatch(/registerFields\(out, ps\)/);
    expect(body).toMatch(/hideInRequest\(params as any, ps\)/);
  });
  it("no other file calls the AI SDK directly", async () => {
    const { execSync } = await import("node:child_process");
    const hits = execSync(`grep -rl "new Anthropic(" src || true`, { encoding: "utf8" }).trim().split("\n").filter(Boolean).sort();
    expect(hits).toEqual(["src/lib/ai/assistant/runner.ts", "src/lib/ai/provider.ts"]);
  });
});
