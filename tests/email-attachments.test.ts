/** Files sent with a written email. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { attachmentsProblem, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS } from "@/lib/comms/attachment-limits";
import { readAttachments } from "@/lib/comms/attachments";

const read = (p: string) => readFileSync(p, "utf8");
const b64 = (s: string) => Buffer.from(s).toString("base64");

describe("email attachments", () => {
  it("takes up to five files, 10 MB together, no programs and nothing empty", () => {
    const file = (name: string, size = 10) => ({ name, size });
    expect(attachmentsProblem([file("statement.pdf"), file("form.docx")])).toBeNull();
    expect(attachmentsProblem(Array.from({ length: MAX_ATTACHMENTS + 1 }, (_, i) => file(`${i}.pdf`)))).toMatch(/up to 5/);
    expect(attachmentsProblem([file("a.pdf", MAX_ATTACHMENT_BYTES), file("b.pdf", 1)])).toMatch(/10 MB/);
    expect(attachmentsProblem([file("setup.EXE")])).toMatch(/program file/);
    expect(attachmentsProblem([file("blank.pdf", 0)])).toMatch(/empty/);
  });

  it("decodes what the dialog sends, keeping only the file's own name", () => {
    const { files, problem } = readAttachments([{ filename: "C:\\temp\\../Statement.pdf", contentBase64: b64("hello") }]);
    expect(problem).toBeNull();
    expect(files[0].filename).toBe("Statement.pdf");
    expect(files[0].content.toString()).toBe("hello");
    expect(readAttachments(undefined)).toEqual({ files: [], problem: null });
  });

  it("lets a request carrying the largest files through the middleware", () => {
    const limit = Number(/middlewareClientMaxBodySize: "(\d+)mb"/.exec(read("next.config.ts"))?.[1]) * 1024 * 1024;
    // base64 is 4/3 of the bytes; the message itself needs room too.
    expect(limit).toBeGreaterThan(Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4 + 100_000);
  });

  it("reaches the mail from Write email", () => {
    const route = read("src/app/api/comms/email-thread/route.ts");
    expect(route).toContain("attachments: attached.files");
    expect(read("src/components/comms/EmailRelatedList.tsx")).toContain("contentBase64: await readBase64(f)");
  });

  it("is not resent without its files", () => {
    const compose = read("src/lib/comms/compose.ts");
    const retry = compose.slice(compose.indexOf("export async function retryEmail"), compose.indexOf("export async function sendScheduledEmail"));
    expect(retry.indexOf("payload.attachments?.length")).toBeGreaterThan(0);
    expect(retry.indexOf("payload.attachments?.length")).toBeLessThan(retry.indexOf("performEmailSend("));
  });
});
