/**
 * Files sent with a written email: the limits the dialog and the send APIs share.
 *
 * The files travel base64 inside the JSON body, so `middlewareClientMaxBodySize`
 * in next.config.ts must stay above 4/3 of MAX_ATTACHMENT_BYTES: past it the
 * body is silently cut and the send fails.
 */
export const MAX_ATTACHMENTS = 5;
/** All files of one mail together. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/** Mail providers refuse these, and a client should not be sent one. */
const PROGRAM = /\.(exe|msi|bat|cmd|com|scr|pif|cpl|jar|js|jse|vbs|vbe|wsf|wsh|hta|ps1|psm1|reg|lnk|dll|apk|app|dmg|sh)$/i;

/** Why these files cannot be sent, or null. */
export function attachmentsProblem(files: { name: string; size: number }[]): string | null {
  if (files.length > MAX_ATTACHMENTS) return `Attach up to ${MAX_ATTACHMENTS} files.`;
  const program = files.find((f) => PROGRAM.test(f.name.trim()));
  if (program) return `"${program.name}" is a program file and cannot be sent.`;
  const empty = files.find((f) => !f.size);
  if (empty) return `"${empty.name}" is empty.`;
  if (files.reduce((n, f) => n + f.size, 0) > MAX_ATTACHMENT_BYTES) return "Attachments can be 10 MB in total.";
  return null;
}
