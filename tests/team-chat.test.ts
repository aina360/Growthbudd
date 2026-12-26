import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NewRoomBody, MAX_BYTES, cleanFileName, directKey, filesProblem, linkParts, mergeMessages, opensInTab, previewText, type ChatMessage, type ChatRoomRow } from "@/lib/chat/rules";
import { can } from "@/lib/auth/rbac";
import { needsRecordDelete } from "@/lib/auth/record-delete";

const f = (name: string, size = 10) => ({ name, size });
const msg = (seq: number, rev = seq, body = `m${seq}`) => ({ id: String(seq), seq, rev, body } as ChatMessage);
const last = (o: Partial<NonNullable<ChatRoomRow["last"]>>) => ({ kind: "text" as const, mine: false, sender: "Pooja Shah", body: "Hello", deleted: false, files: 0, fileName: null, ...o });

describe("team chat rules", () => {
  it("gives a pair one key, whoever starts", () => {
    expect(directKey("B", "a")).toBe(directKey("a", "b"));
  });

  it("needs a name and people for a group", () => {
    const id = "6dcac691-035e-4d4c-b999-8d5902185473";
    expect(NewRoomBody.safeParse({ kind: "group", name: "  ", userIds: [id] }).success).toBe(false);
    expect(NewRoomBody.safeParse({ kind: "group", name: "Ops", userIds: [] }).success).toBe(false);
    expect(NewRoomBody.safeParse({ kind: "group", name: " Ops ", userIds: [id] })).toMatchObject({ success: true, data: { name: "Ops" } });
  });

  it("refuses programs, empty files, too many and too large", () => {
    expect(filesProblem([f("KYC form.pdf"), f("sheet.xlsx")])).toBeNull();
    expect(filesProblem([f("photo.jpg.EXE ")])).toMatch(/program/);
    expect(filesProblem([f("a.pdf", 0)])).toMatch(/empty/);
    expect(filesProblem(Array.from({ length: 6 }, () => f("a.pdf")))).toMatch(/5 files/);
    expect(filesProblem([f("a.pdf", MAX_BYTES), f("b.pdf", 1)])).toMatch(/25 MB/);
  });

  it("keeps a file's own name, in any script, without a path or hidden characters", () => {
    expect(cleanFileName("C:\\Users\\x\\रिपोर्ट.pdf")).toBe("रिपोर्ट.pdf");
    expect(cleanFileName("../../etc/passwd")).toBe("passwd");
    expect(cleanFileName("inv\u202efdp.exe\n")).toBe("invfdp.exe");
    expect(cleanFileName("a".repeat(300) + ".pdf")).toHaveLength(150);
    expect(cleanFileName("a".repeat(300) + ".pdf").endsWith(".pdf")).toBe(true);
    expect(cleanFileName("")).toBe("file");
  });

  it("opens only pictures and PDFs in the tab", () => {
    expect(["image/png", "application/pdf"].every(opensInTab)).toBe(true);
    expect(["image/svg+xml", "text/html", "application/octet-stream"].some(opensInTab)).toBe(false);
  });

  it("links web addresses only", () => {
    expect(linkParts("See https://amfi.com/a?b=1, and (www.sebi.gov.in).")).toEqual([
      { text: "See " }, { text: "https://amfi.com/a?b=1", href: "https://amfi.com/a?b=1" }, { text: ", and (" },
      { text: "www.sebi.gov.in", href: "https://www.sebi.gov.in" }, { text: ")." },
    ]);
    expect(linkParts("javascript:alert(1)")).toEqual([{ text: "javascript:alert(1)" }]);
  });

  it("says in the list who wrote, and what", () => {
    expect(previewText(last({}), "group")).toBe("Pooja: Hello");
    expect(previewText(last({}), "direct")).toBe("Hello");
    expect(previewText(last({ mine: true, body: null, files: 1, fileName: "a.pdf" }), "group")).toBe("You: a.pdf");
    expect(previewText(last({ body: null, files: 3 }), "direct")).toBe("3 files");
    expect(previewText(last({ deleted: true, body: null }), "direct")).toBe("Message deleted");
  });

  it("keeps the newest version of each message, in order", () => {
    const have = [msg(1), msg(2), msg(3)];
    const got = mergeMessages(have, [msg(4), msg(2, 5, "changed")]);
    expect(got.map((m) => m.body)).toEqual(["m1", "changed", "m3", "m4"]);
    expect(mergeMessages(got, [msg(2)])[1].body).toBe("changed");
    expect(mergeMessages(have, [])).toBe(have);
  });

  it("lets anyone take back their own message: no DELETE route needs 'Delete records'", () => {
    expect(needsRecordDelete("PATCH", "/api/chat/rooms/x/messages/y")).toBe(false);
  });

  it("is for everyone who works here, unless the owner unticks it, and never for a client", () => {
    for (const r of ["owner", "rm", "ops", "team_member", "insurance_team", "viewer"]) expect(can([r], "chat.use")).toBe(true);
    expect(can(["investor"], "chat.use")).toBe(false);
    expect(can(["rm"], "chat.use", ["lead.view.assigned"])).toBe(false);
    expect(can(["rm"], "chat.use", ["chat.use"])).toBe(true);
  });

  it("checks that permission in every handler", () => {
    const files = readdirSync("src/app/api/chat", { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith("route.ts"))
      .map((f) => `src/app/api/chat/${f}`);
    expect(files.length).toBeGreaterThanOrEqual(8);
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src.match(/requireCap\(session\.roles, "chat\.use", session\.permissions\)/g)?.length, f).toBe(src.match(/export async function (GET|POST|PATCH|PUT|DELETE)/g)?.length);
    }
  });
});
