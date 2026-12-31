/** The firm's insurance letterhead, against the database. */

import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/db/client";
import { insuranceIssuanceSettings, tenants } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth/session";
import { type Letterhead, letterheadOf, type LetterheadSettings, LOGO_MAX_BYTES } from "./letterhead";

export async function loadLetterheadSettings(tx: Tx, tenantId: string): Promise<LetterheadSettings> {
  const [r] = await tx.select({ v: insuranceIssuanceSettings.letterhead }).from(insuranceIssuanceSettings).where(eq(insuranceIssuanceSettings.tenantId, tenantId)).limit(1);
  return r?.v ?? {};
}

export async function loadLetterhead(tx: Tx, tenantId: string): Promise<Letterhead> {
  const [t] = await tx.select({ displayName: tenants.displayName, legalName: tenants.legalName, phone: tenants.phone, email: tenants.email, logoUrl: tenants.logoUrl, address: tenants.address }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  return letterheadOf(t ?? { displayName: null, legalName: null, phone: null, email: null, logoUrl: null }, await loadLetterheadSettings(tx, tenantId));
}

const line = (max: number) => z.string().trim().max(max);
export const LetterheadBody = z.object({
  name: line(120), address: line(300), phone: line(60), email: z.union([z.literal(""), line(120).email("Check the email.")]),
  logo: z.string().max(Math.ceil(LOGO_MAX_BYTES * 1.4)).regex(/^$|^data:image\/(png|jpe?g);base64,[A-Za-z0-9+/=]+$/, "The logo must be a PNG or JPG image."),
  team: z.array(z.object({ name: line(80).min(1), role: line(80), phone: line(40), email: line(120) })).max(9), points: z.array(line(200).min(1)).max(14),
});

export async function saveLetterhead(tx: Tx, s: SessionUser, v: LetterheadSettings): Promise<void> {
  const row = { letterhead: v, updatedBy: s.userId, updatedAt: new Date() };
  await tx.insert(insuranceIssuanceSettings).values({ tenantId: s.tenantId, ...row }).onConflictDoUpdate({ target: insuranceIssuanceSettings.tenantId, set: row });
  await recordAudit(tx, { tenantId: s.tenantId, actorUserId: s.userId, action: "insurance.letterhead", entityType: "tenant", entityId: s.tenantId, after: { ...v, logo: v.logo ? "set" : "" } });
}
