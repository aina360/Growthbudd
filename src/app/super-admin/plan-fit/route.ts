/**
 * GET /super-admin/plan-fit — the Plan Fit Meeting questionnaire Aina's team uses with MFD
 * firms (DIY vs Aina Growth Partner). It is one self-contained HTML page (plan-fit.html,
 * beside this file), served whole rather than as a React page; it saves meetings through
 * /api/super-admin/plan-fit/meetings. Aina Admin only: the middleware already sends a
 * visitor without the Aina Admin session to the login page, and this checks again.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getSession } from "@/lib/auth/session";
import { canPlatform } from "@/lib/auth/rbac";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

let cached: string | null = null;

async function pageHtml(): Promise<string> {
  if (cached && process.env.NODE_ENV === "production") return cached;
  cached = await readFile(join(process.cwd(), "src/app/super-admin/plan-fit/plan-fit.html"), "utf8");
  return cached;
}

// A relative Location is valid HTTP and survives the proxy (no internal host leaks in).
const go = (to: string) => new Response(null, { status: 307, headers: { Location: to, "Cache-Control": "no-store" } });

export async function GET() {
  const session = await getSession();
  if (!session) return go(`/login?next=${encodeURIComponent("/super-admin/plan-fit")}`);
  if (!canPlatform(session.roles, "platform.sales.meetings")) return go("/dashboard");
  return new Response(await pageHtml(), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, private",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
