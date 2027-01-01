/**
 * GET  /api/chat/rooms/[id]/messages — the latest page; ?before= a place in the
 *      chat (older ones); ?after= the last number seen (new and changed ones)
 * POST /api/chat/rooms/[id]/messages — multipart: body, files, replyTo, clientKey
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { badRequest, chatCaller, idOr404 } from "@/lib/chat/http";
import { tellPhones } from "@/lib/chat/phone";
import { MAX_BODY, MAX_BYTES, cleanFileName, filesProblem } from "@/lib/chat/rules";
import { assertCanWrite, readMessages, sendMessage, type StoredFile } from "@/lib/chat/service";
import { isUuid } from "@/lib/couriers/entry";
import { sniffMime } from "@/lib/storage/file-sniff";
import { deleteObject, putObject } from "@/lib/storage/s3";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

function place(v: string | null): number | undefined {
  if (v == null) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 2_000_000_000) throw badRequest("Check the details.");
  return n;
}

export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "chat.use", session.permissions);
    const { me, run } = await chatCaller(session);
    const id = idOr404((await params).id);
    const q = req.nextUrl.searchParams;
    const at = { before: place(q.get("before")), after: place(q.get("after")) };
    return NextResponse.json(await run((tx) => readMessages(tx, me, id, at)));
  } catch (err) {
    return handleApiError(err);
  }
}

/** What the bytes say it is. A picture or PDF is only ever shown when it really is one. */
function trueType(declared: string, buf: Buffer): string {
  const seen = sniffMime(buf);
  if (seen && (seen.startsWith("image/") || seen === "application/pdf")) return seen;
  return !declared || /^(image\/|text\/html|application\/(pdf|xhtml))/i.test(declared) ? "application/octet-stream" : declared.slice(0, 120);
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const stored: StoredFile[] = [];
  const cleanUp = () => Promise.all(stored.map((f) => deleteObject(f.key).catch(() => {})));
  try {
    const session = await requireSession();
    requireCap(session.roles, "chat.use", session.permissions);
    const { me, run } = await chatCaller(session, { write: true });
    const id = idOr404((await params).id);
    // Refused before it is read into memory.
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES + 512 * 1024) throw badRequest("Files in one message can be 25 MB together.");
    await run((tx) => assertCanWrite(tx, me, id));

    const form = await req.formData().catch(() => null);
    if (!form) throw badRequest("Check the message.");
    const text = (k: string) => { const v = form.get(k); return typeof v === "string" ? v : ""; };
    const body = text("body").replace(/\r\n/g, "\n").trim();
    if (body.length > MAX_BODY) throw badRequest(`Keep a message under ${MAX_BODY} letters.`);
    const files = form.getAll("files").filter((f): f is File => typeof f !== "string");
    if (!body && !files.length) throw badRequest("Write a message or add a file.");
    const problem = filesProblem(files);
    if (problem) throw badRequest(problem);
    const clientKey = text("clientKey").slice(0, 60) || null;
    const replyToId = isUuid(text("replyTo")) ? text("replyTo") : null;

    // Stored outside any transaction, then recorded.
    for (const f of files) {
      const name = cleanFileName(f.name);
      const buf = Buffer.from(await f.arrayBuffer());
      const type = trueType(f.type, buf);
      const key = `tenants/${me.tenantId}/chat/${id}/${crypto.randomUUID()}-${name.replace(/[^\w.-]+/g, "_").slice(-60)}`;
      await putObject(key, buf, type);
      stored.push({ name, type, size: f.size, key });
    }
    const sent = await run((tx) => sendMessage(tx, me, id, { body, replyToId, clientKey, files: stored }));
    if (sent.isNew) tellPhones(me, id, sent.seq);
    else await cleanUp();
    return NextResponse.json({ seq: sent.seq }, { status: 201 });
  } catch (err) {
    await cleanUp();
    return handleApiError(err);
  }
}
