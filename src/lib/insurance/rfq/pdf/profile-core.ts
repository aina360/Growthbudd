/** What the RFQ and quotation PDFs say about the firm, as the owner sets it. Pure, for the form and the server. */

import { z } from "zod";

const line = (max: number) => z.string().trim().max(max);
/** A PNG or JPG, small enough to sit in the setting. */
export const LOGO_MAX_BYTES = 400 * 1024;
export const LOGO = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/;

const email = z.union([z.literal(""), line(200).email()]);
/** Every part is sent: a request cut short must not blank what is saved. */
export const PdfProfileSave = z.object({
  name: line(120), address: line(300), phone: line(60), email,
  logo: z.string().max(Math.ceil(LOGO_MAX_BYTES / 3) * 4 + 40).regex(LOGO).nullable(),
  team: z.array(z.object({ name: line(80).min(1), role: line(80), phone: line(30), email })).max(12),
});
/** A blank prints the firm's own. */
export type PdfProfile = z.infer<typeof PdfProfileSave>;
export const EMPTY_PROFILE: PdfProfile = { name: "", address: "", phone: "", email: "", logo: null, team: [] };

export function profileError(issues: z.ZodIssue[]): string {
  const at = (k: string) => issues.some((i) => i.path.includes(k));
  if (at("logo")) return "The logo must be a PNG or JPG under 400 KB.";
  if (at("team")) return "Each person needs a name, and an email in the right form.";
  if (at("email")) return "Check the email.";
  return "Invalid request";
}
