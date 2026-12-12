import { readFile } from "node:fs/promises";
import { join } from "node:path";

let cached: string | null = null;

/** The Plan Fit Meeting page (one self-contained HTML file), served whole by both of its addresses. */
export async function planFitPage(): Promise<Response> {
  if (!cached || process.env.NODE_ENV !== "production") {
    cached = await readFile(join(process.cwd(), "src/app/super-admin/plan-fit/plan-fit.html"), "utf8");
  }
  return new Response(cached, {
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
