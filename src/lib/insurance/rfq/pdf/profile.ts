/** The firm as the RFQ and quotation PDFs show it: the owner's setting, else the firm's own details. */

import { eq } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { insuranceRfqSettings, tenants } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import type { PdfFirm } from "./documents";
import { EMPTY_PROFILE, LOGO, type PdfProfile } from "./profile-core";

const logoBytes = (dataUrl: string | null) => (dataUrl && LOGO.test(dataUrl) ? new Uint8Array(Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64")) : null);

export async function loadPdfProfile(tx: Tx, tenantId: string): Promise<{ profile: PdfProfile; own: Omit<PdfProfile, "team" | "logo"> & { logoUrl: string | null } }> {
  const [set] = await tx.select({ p: insuranceRfqSettings.pdfProfile }).from(insuranceRfqSettings).where(eq(insuranceRfqSettings.tenantId, tenantId)).limit(1);
  const [t] = await tx.select({ displayName: tenants.displayName, legalName: tenants.legalName, address: tenants.address, phone: tenants.phone, email: tenants.email, logoUrl: tenants.logoUrl }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const a = t?.address, place = [a?.city, a?.state, a?.pincode].filter(Boolean).join(" ");
  return {
    profile: { ...EMPTY_PROFILE, ...(set?.p ?? {}) },
    own: { name: t?.displayName || t?.legalName || "", address: [[a?.line1, a?.line2].filter(Boolean).join(", "), place].filter(Boolean).join("\n"), phone: t?.phone ?? "", email: t?.email ?? "", logoUrl: t?.logoUrl ?? null },
  };
}

/** Fetched outside a transaction: the firm's own logo is a web address. */
export type PdfFirmSource = Awaited<ReturnType<typeof loadPdfProfile>>;
export async function pdfFirm({ profile: p, own }: PdfFirmSource): Promise<PdfFirm> {
  return { name: p.name || own.name, address: p.address || own.address, phone: p.phone || own.phone, email: p.email || own.email, team: p.team, logo: logoBytes(p.logo) ?? (await fetchLogo(own.logoUrl)) };
}
async function fetchLogo(url: string | null): Promise<Uint8Array | null> {
  if (!url) return null;
  try {
    const base = (process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
    const res = await fetch(/^https?:/i.test(url) ? url : `${base}${url.startsWith("/") ? "" : "/"}${url}`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
  } catch { return null; }
}

export async function savePdfProfile(tx: Tx, tenantId: string, userId: string, profile: PdfProfile): Promise<void> {
  const { profile: before } = await loadPdfProfile(tx, tenantId), set = { pdfProfile: profile, updatedBy: userId, updatedAt: new Date() };
  await tx.insert(insuranceRfqSettings).values({ tenantId, ...set }).onConflictDoUpdate({ target: insuranceRfqSettings.tenantId, set });
  // The picture itself is not history.
  const shown = (p: PdfProfile) => ({ ...p, logo: p.logo ? "set" : null });
  await recordAudit(tx, { tenantId, actorUserId: userId, action: "insurance_rfq.pdf_profile", entityType: "tenant", entityId: tenantId, before: shown(before), after: shown(profile) });
}
