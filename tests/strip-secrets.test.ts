/** No sign-in secret is written to the audit log or sent to a browser with a user record. */
import { describe, expect, it } from "vitest";
import { recordAudit } from "@/lib/audit";
import { stripSecrets } from "@/lib/strip-secrets";

const SECRET = "$2b$12$not-a-real-hash";

describe("secrets out of records", () => {
  it("drops them in both spellings and at any depth, and keeps the rest", () => {
    const out = stripSecrets({
      id: "1", name: "A", passwordHash: SECRET, password_hash: SECRET, twoFaSecret: SECRET, twoFaBackupCodes: [SECRET], twoFaEnabled: true,
      nested: { list: [{ token_hash: SECRET, tokenId: "t1" }] }, clientSecret: SECRET, savedPassword: true, passwordResetAt: "2026-12-01", pincode: "390001", countryCode: "IN",
    });
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(out).toEqual({ id: "1", name: "A", twoFaEnabled: true, nested: { list: [{ tokenId: "t1" }] }, savedPassword: true, passwordResetAt: "2026-12-01", pincode: "390001", countryCode: "IN" });
    expect(stripSecrets(null)).toBeNull();
  });

  it("recordAudit writes none, not even in the cut-off text of a long record", async () => {
    const written: any[] = [];
    const tx = { insert: () => ({ values: async (v: any) => { written.push(v); } }) } as any;
    const user = { id: "1", passwordHash: SECRET, twoFaSecret: SECRET, name: "A" };
    await recordAudit(tx, { tenantId: "t", action: "employee.update", before: user, after: { ...user, notes: "x".repeat(6000) }, meta: { user } });
    expect(written).toHaveLength(1);
    expect(written[0].after.__truncated).toBe(true);
    expect(written[0].before).toEqual({ id: "1", name: "A" });
    expect(JSON.stringify(written[0])).not.toContain(SECRET);
  });
});
