/**
 * The comment left on a proposal's task when it is accepted: when, who, and
 * whose proposal (name, email, PAN). Also that every path which marks a
 * proposal accepted closes its tasks.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { acceptedComment, indiaDateTime } from "@/lib/proposals/accepted-comment";

const at = new Date("2026-12-16T10:15:00.000Z"); // 3:45 pm in India
const client = { name: "Adi Demo", email: "adi@example.com", pan: "ABCDE1234F" };

describe("the acceptance comment", () => {
  it("prints India time", () => {
    expect(indiaDateTime(at)).toBe("16 Dec 2026 at 3:45 pm");
  });

  it("says the client accepted, with their name, email and PAN", () => {
    const text = acceptedComment({ proposalNumber: "PR-7", at, by: { via: "client", signatureName: "Adi" }, client });
    expect(text).toBe(
      [
        "Proposal PR-7 was accepted by the client on 16 Dec 2026 at 3:45 pm (IST), through the proposal link.",
        "Client: Adi Demo",
        "Email: adi@example.com",
        "PAN: ABCDE1234F",
        "Signed as: Adi",
      ].join("\n"),
    );
  });

  it("names the team member who marked it accepted for the client", () => {
    const text = acceptedComment({ proposalNumber: "PR-7", at, by: { via: "staff", userName: "Ravi Shah" }, client });
    expect(text).toContain("was marked accepted on 16 Dec 2026 at 3:45 pm (IST) by Ravi Shah on behalf of the client.");
    expect(text).toContain("Client: Adi Demo\nEmail: adi@example.com\nPAN: ABCDE1234F");
  });

  it("says so when a detail is not on record, and lists a part acceptance", () => {
    const text = acceptedComment({
      proposalNumber: "PR-7",
      at,
      by: { via: "rule" },
      client: { name: "Adi Demo", email: null, pan: null },
      partial: { accepted: ["A Flexi Cap"], total: 3 },
    });
    expect(text).toContain("marked partly accepted");
    expect(text).toContain("by a workflow rule");
    expect(text).toContain("Email: Not on record\nPAN: Not on record");
    expect(text).toContain("Accepted 1 of 3 recommendations: A Flexi Cap");
  });
});

describe("every path that accepts a proposal closes its tasks", () => {
  it.each([
    "src/app/api/public/proposals/accept/route.ts",
    "src/app/api/proposals/[id]/route.ts",
    "src/lib/workflow-rules/after-update.ts",
  ])("%s", (file) => {
    expect(readFileSync(file, "utf8")).toContain("closeProposalTasksOnAcceptance(");
  });
});
