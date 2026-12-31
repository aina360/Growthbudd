/** GET /api/chat/files/[fileId] — download it; ?view=1 opens a picture or PDF in the tab. */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { chatCaller, idOr404 } from "@/lib/chat/http";
import { opensInTab } from "@/lib/chat/rules";
import { getFile } from "@/lib/chat/service";
import { getObjectBytes } from "@/lib/storage/s3";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ fileId: string }> }) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "chat.use", session.permissions);
    const { me, run } = await chatCaller(session);
    const id = idOr404((await params).fileId);
    const f = await run((tx) => getFile(tx, me, id));
    const view = req.nextUrl.searchParams.get("view") === "1" && opensInTab(f.type);
    const bytes = await getObjectBytes(f.key);
    const encoded = encodeURIComponent(f.name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": view ? f.type : "application/octet-stream",
        "Content-Disposition": `${view ? "inline" : "attachment"}; filename="${f.name.replace(/[^\x20-\x7E]|["\\]/g, "_")}"; filename*=UTF-8''${encoded}`,
        "Content-Length": String(bytes.length),
        "X-Content-Type-Options": "nosniff",
        // A file never changes, so a picture is not fetched again on every visit.
        "Cache-Control": view ? "private, max-age=86400" : "private, no-store",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
