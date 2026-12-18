import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * A response to the feedback link is stored as a closed service_requests row of
 * type 'feedback' (Client Feedback reads it from there), but it is not a
 * service request: every Service Requests surface leaves it out.
 */
const read = (p: string) => readFileSync(p, "utf8");

describe("feedback entries stay out of Service Requests", () => {
  it("the list page, its API, the export and the client's related list/count filter them out", () => {
    expect(read("src/app/dashboard/service-requests/page.tsx")).toContain('notFeedbackSql("sr")');
    expect(read("src/app/api/service-requests/route.ts")).toContain('notFeedbackSql("service_requests")');
    expect(read("src/lib/export/modules/work.ts")).toContain('notFeedbackSql("sr")');
    expect(read("src/app/api/search/route.ts")).toContain("sr.type IS DISTINCT FROM 'feedback'");
    expect(read("src/lib/investors/related-lists.ts")).toContain("s.type IS DISTINCT FROM 'feedback'");
    expect(read("src/lib/investors/related-counts.ts")).toContain("s.type IS DISTINCT FROM 'feedback'");
  });
  it("Client Feedback still reads them, and the detractor alert opens Client Feedback", () => {
    expect(read("src/app/dashboard/support/feedback/page.tsx")).toContain('eq(serviceRequests.type, "feedback")');
    expect(read("src/lib/feedback/web-form.ts")).toContain('linkUrl: "/dashboard/support/feedback"');
  });
});
