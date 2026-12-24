/**
 * Which firm a signed-out visitor to /client/login belongs to: the invite
 * link (?firm=), else the white-label host, else the last firm used on this
 * browser. Server only.
 */
import { cookies, headers } from "next/headers";
import { withTenant } from "@/db/client";
import { resolveTenantByHost } from "@/lib/tenant/host";
import { loadClientFirm, loadClientFirmLook, type ClientFirm } from "./firm";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LoginFirm = { firm: ClientFirm; logoUrl: string | null; themeCss: string };

export async function loginFirm(asked: string | undefined): Promise<LoginFirm | null> {
  let firmId = asked && UUID.test(asked) ? asked.toLowerCase() : null;
  if (!firmId) firmId = (await resolveTenantByHost((await headers()).get("host")))?.tenantId ?? null;
  if (!firmId) {
    const remembered = (await cookies()).get("mfd_client_firm")?.value;
    if (remembered && UUID.test(remembered)) firmId = remembered;
  }
  if (!firmId) return null;
  const id = firmId;
  return withTenant(id, async (tx) => {
    const firm = await loadClientFirm(tx, id);
    return firm ? { firm, ...(await loadClientFirmLook(tx, id)) } : null;
  }).catch(() => null);
}
