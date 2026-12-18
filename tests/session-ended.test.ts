/**
 * The "Session ended" popup (2026-12-18): a signed-out answer from the CRM's own
 * API opens it; a 401 that means something else does not.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isSessionEndedResponse, sameSitePath } from "@/lib/auth/session-ended";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("which answers mean the session ended", () => {
  it("counts the middleware's and requireSession's 401", () => {
    expect(isSessionEndedResponse({ path: "/api/investors", status: 401, error: "not authenticated" })).toBe(true);
    expect(isSessionEndedResponse({ path: "/api/investors/abc", status: 401, error: "session revoked" })).toBe(true);
  });

  it("ignores other statuses and other 401s", () => {
    expect(isSessionEndedResponse({ path: "/api/investors", status: 403, error: "not authenticated" })).toBe(false);
    expect(isSessionEndedResponse({ path: "/api/investors", status: 401, error: "invalid credentials" })).toBe(false);
    expect(isSessionEndedResponse({ path: "/api/investors", status: 401 })).toBe(false);
  });

  it("leaves the sign-in, public, client-login and admin surfaces alone", () => {
    for (const path of ["/api/auth/login", "/api/public/pricing/quote", "/api/client/family-share", "/api/super-admin/tenants", "/api/webhooks/resend"]) {
      expect(isSessionEndedResponse({ path, status: 401, error: "not authenticated" })).toBe(false);
    }
  });

  it("only watches calls to this site's API", () => {
    expect(sameSitePath("/api/investors", "https://crm.example")).toBe("/api/investors");
    expect(sameSitePath(new URL("https://crm.example/api/tasks?x=1"), "https://crm.example")).toBe("/api/tasks");
    expect(sameSitePath("https://other.example/api/investors", "https://crm.example")).toBeNull();
    expect(sameSitePath({ url: "/api/leads" }, "https://crm.example")).toBe("/api/leads");
  });
});

describe("wiring", () => {
  it("is mounted in the dashboard shell and says what the firm asked for", () => {
    expect(read("src/app/dashboard/layout.tsx")).toContain("<SessionEndedGuard />");
    const guard = read("src/components/common/SessionEndedGuard.tsx");
    expect(guard).toContain("Sign in again");
    expect(read("src/lib/auth/session-ended.ts")).toContain('"Session ended"');
  });
});
