/** The attachments of a send request: their shape, and the bytes checked. SERVER-ONLY. */
import { z } from "zod";
import { cleanFileName } from "@/lib/chat/rules";
import { attachmentsProblem, MAX_ATTACHMENTS } from "./attachment-limits";

export const AttachmentsInput = z
  .array(z.object({ filename: z.string().min(1).max(200), contentBase64: z.string().min(1) }))
  .max(MAX_ATTACHMENTS)
  .optional();

/** Decoded, with bare file names; or why they cannot be sent. */
export function readAttachments(
  input: z.infer<typeof AttachmentsInput>,
): { files: { filename: string; content: Buffer }[]; problem: string | null } {
  const files = (input ?? []).map((a) => ({
    filename: cleanFileName(a.filename),
    content: Buffer.from(a.contentBase64, "base64"),
  }));
  return { files, problem: attachmentsProblem(files.map((f) => ({ name: f.filename, size: f.content.length }))) };
}
