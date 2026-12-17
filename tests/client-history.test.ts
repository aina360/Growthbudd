/**
 * The client Timeline (2026-12-17): the wording of its lines, and the wiring that
 * must not drift (the database writes the history; the profile shows the button;
 * the signed-in person is who a change is credited to).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CLIENT_FIELD_LABELS, describeClientChanges, describeClientDocument, emptyClientLookups, hiddenClientColumns,
} from "@/lib/investors/history-format";
import { openActorSlot, signedInUser } from "@/lib/tenant-context";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

const lookups = emptyClientLookups();
lookups.users.set("u1", "Hardip Saha").set("u2", "Aditya Panchal");
lookups.families.set("f1", "Panchal Family");
lookups.customFields.set("blood_group", "Blood group");

describe("client changes", () => {
  it("reads as field, from, to, with names and dates", () => {
    const lines = describeClientChanges({
      phone: { from: null, to: "9876543210" },
      rm_id: { from: "u1", to: "u2" },
      status: { from: "active", to: "redemption_risk" },
      next_review_at: { from: null, to: "2027-12-15T18:30:00+00:00" },
      family_id: { from: null, to: "f1" },
    }, lookups);
    expect(lines.map((l) => l.field)).toEqual(["status", "rm_id", "family_id", "phone", "next_review_at"]);
    expect(lines[0]).toMatchObject({ label: "Client Status", from: "Active", to: "Redemption risk" });
    expect(lines[1]).toMatchObject({ from: "Hardip Saha", to: "Aditya Panchal" });
    // Midnight in India on the 16th, stored as the 15th in UTC.
    expect(lines[4].to).toBe("16 Dec 2027");
  });

  it("never prints a whole PAN", () => {
    const [own] = describeClientChanges({ pan: { from: "MINOR:ABCDE1234F:RIA", to: "PQRST6789U" } }, lookups);
    expect(own.from).toBe("Guardian’s PAN");
    expect(own.to).toBe("PQR••••9U");
    const nominees = describeClientChanges({
      nominees: {
        from: [{ name: "Ria", relation: "Daughter", sharePct: 50, pan: "ABCDE1234F" }],
        to: [{ name: "Ria", relation: "Daughter", sharePct: 100, pan: "PQRST6789U" }, { name: "Om" }],
      },
    }, lookups);
    expect(nominees[0].lines).toEqual(["Ria (Daughter) — Share %: 50 → 100, Identity number updated", "Added Om"]);
    const entity = describeClientChanges({ type_details: { from: {}, to: { karta: { name: "Om", pan: "ABCDE1234F" } } } }, lookups);
    expect(JSON.stringify(entity)).not.toContain("ABCDE1234F");
  });

  it("says a list once, not again through its old single columns", () => {
    const lines = describeClientChanges({
      nominees: { from: [], to: [{ name: "Ria" }] },
      nominee_name: { from: null, to: "Ria" },
    }, lookups);
    expect(lines.map((l) => l.field)).toEqual(["nominees"]);
  });

  it("names custom fields, and reads events and documents as sentences", () => {
    expect(describeClientChanges({ custom_fields: { from: null, to: { blood_group: "O+" } } }, lookups)[0].lines).toEqual(["Blood group: O+"]);
    expect(describeClientChanges({ deleted_at: { from: null, to: "2026-12-17T10:00:00Z" } }, lookups)[0]).toMatchObject({ kind: "event", to: "Was moved to Trash" });
    expect(describeClientDocument("document_added", "PAN card.pdf")[0]).toMatchObject({ label: "Document added", to: "PAN card.pdf", topic: "Documents" });
  });

  it("leaves out what the viewer's licence hides", () => {
    const hidden = hiddenClientColumns((field) => field === "email");
    const lines = describeClientChanges({
      email: { from: null, to: "a@b.in" }, phone: { from: null, to: "9876543210" }, pan: { from: null, to: "PQRST6789U" },
    }, lookups, hidden);
    expect(lines.map((l) => l.field)).toEqual(["email"]);
  });
});

describe("who a change is credited to", () => {
  it("is seen by the code that awaited the sign-in, for their own firm only", async () => {
    // The shape requireSession has: the slot is opened before the first await.
    const signIn = () => {
      const signedIn = openActorSlot();
      return Promise.resolve().then(() => signedIn("u1", "firm-a"));
    };
    await signIn();
    expect(signedInUser("firm-a")).toBe("u1");
    expect(signedInUser("firm-b")).toBeNull();
  });
});

describe("wiring", () => {
  const sqlText = read("drizzle/migrations/0370_client_history.sql");
  const quoted = sqlText.match(/tracked text\[\] := ARRAY\[([\s\S]*?)\];/)![1].match(/'([a-z_0-9]+)'/g)!.map((s) => s.slice(1, -1));
  const onColumns = sqlText.match(/AFTER INSERT OR UPDATE OF([\s\S]*?)ON investors/)![1].split(",").map((s) => s.trim()).filter(Boolean);

  it("tracks the same columns in the trigger and its list, each with a label", () => {
    expect([...onColumns].sort()).toEqual([...quoted].sort());
    expect(quoted.filter((c) => !CLIENT_FIELD_LABELS[c])).toEqual([]);
    expect(Object.keys(CLIENT_FIELD_LABELS).filter((c) => !quoted.includes(c))).toEqual([]);
  });

  it("does not record the figures the CRM works out", () => {
    for (const column of ["aum", "active_sip_amount", "health_score", "last_contact_at", "updated_at"]) {
      expect(quoted).not.toContain(column);
    }
  });

  it("keeps the history out of merges and the placeholder sweep", () => {
    expect(sqlText).toContain("client_id uuid NOT NULL REFERENCES investors(id) ON DELETE CASCADE");
    expect(sqlText).not.toMatch(/^\s*investor_id uuid/m);
  });

  it("shows the button on the profile and credits the signed-in person", () => {
    expect(read("src/app/dashboard/investors/[id]/page.tsx")).toContain("<ClientTimelineButton id={inv.id} />");
    expect(read("src/db/client.ts")).toContain("opts?.userId ?? signedInUser(tenantId)");
    expect(read("src/lib/auth/session.ts")).toContain("const signedIn = openActorSlot();");
  });
});
