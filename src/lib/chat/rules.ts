/**
 * Team Chat — the rules both the screen and the server use. Pure.
 */

import { z } from "zod";

export const MAX_BODY = 4000;
export const MAX_FILES = 5;
/** All files of one message together. */
export const MAX_BYTES = 25 * 1024 * 1024;
export const MAX_GROUP = 200;

const uuid = z.string().uuid();
const name = z.string().trim().min(1, "Name the group.").max(80, "Keep the name under 80 letters.");
const people = z.array(uuid).min(1, "Pick at least one person.").max(MAX_GROUP - 1, `A group holds up to ${MAX_GROUP} people.`);

export const NewRoomBody = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("direct"), userId: uuid }),
  z.object({ kind: z.literal("group"), name, userIds: people }),
]);

export const RoomChange = z.discriminatedUnion("action", [
  z.object({ action: z.literal("rename"), name }),
  z.object({ action: z.literal("add"), userIds: people }),
  z.object({ action: z.literal("remove"), userId: uuid }),
  z.object({ action: z.literal("admin"), userId: uuid, isAdmin: z.boolean() }),
  z.object({ action: z.literal("mute"), muted: z.boolean() }),
  z.object({ action: z.literal("leave") }),
]);
export type RoomChange = z.infer<typeof RoomChange>;

export type ChatRoomRow = {
  id: string;
  kind: "direct" | "group";
  name: string;
  avatarUrl: string | null;
  /** The other person, in a one-to-one chat. */
  userId: string | null;
  /** False when that person has left the firm or may not use chat: it can be read, not written to. */
  open: boolean;
  members: number;
  muted: boolean;
  unread: number;
  lastSeq: number;
  lastAt: string;
  last: { kind: "text" | "system"; mine: boolean; sender: string | null; body: string | null; deleted: boolean; files: number; fileName: string | null } | null;
};

export type ChatFile = { id: string; name: string; type: string; size: number };

export type ChatMessage = {
  id: string;
  seq: number;
  rev: number;
  kind: "text" | "system";
  senderId: string | null;
  sender: string | null;
  body: string | null;
  deleted: boolean;
  at: string;
  clientKey: string | null;
  replyTo: { id: string; sender: string | null; text: string } | null;
  files: ChatFile[];
};

export type ChatPerson = { id: string; name: string; role: string; avatarUrl: string | null };
export type ChatMember = ChatPerson & { isAdmin: boolean; active: boolean };
export type ChatRoomDetail = { id: string; kind: "direct" | "group"; name: string; muted: boolean; canManage: boolean; members: ChatMember[] };

/** One key for a pair of people, whoever starts the chat. */
export const directKey = (a: string, b: string) => [a.toLowerCase(), b.toLowerCase()].sort().join(":");

// Programs and scripts: nobody sends these for work, and one click runs them.
const BLOCKED = /\.(exe|msi|bat|cmd|com|scr|pif|cpl|jar|js|jse|vbs|vbe|wsf|wsh|hta|ps1|psm1|reg|lnk|dll|apk|app|dmg|sh)$/i;

/** Why these files cannot be sent, or null. */
export function filesProblem(files: { name: string; size: number }[]): string | null {
  if (files.length > MAX_FILES) return `Send up to ${MAX_FILES} files at a time.`;
  const bad = files.find((f) => BLOCKED.test(f.name.trim()));
  if (bad) return `"${bad.name}" is a program file and cannot be sent.`;
  const empty = files.find((f) => !f.size);
  if (empty) return `"${empty.name}" is empty.`;
  if (files.reduce((n, f) => n + f.size, 0) > MAX_BYTES) return "Files in one message can be 25 MB together.";
  return null;
}

/** The name as sent, without a path or control characters. Any script is kept. */
export function cleanFileName(raw: string): string {
  const base = (raw || "").split(/[\\/]/).pop() ?? "";
  const n = base.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  if (n.length <= 150) return n || "file";
  const dot = n.lastIndexOf(".");
  const ext = dot > 0 && n.length - dot <= 10 ? n.slice(dot) : "";
  return n.slice(0, 150 - ext.length) + ext;
}

/** Shown in the chat itself. Decided from the file's bytes when it was sent. */
export const isPicture = (type: string) => /^image\/(png|jpeg|gif|webp)$/.test(type);
export const opensInTab = (type: string) => isPicture(type) || type === "application/pdf";

export function previewText(last: ChatRoomRow["last"], kind: ChatRoomRow["kind"]): string {
  if (!last) return "";
  if (last.kind === "system") return last.body ?? "";
  const what = last.deleted ? "Message deleted" : last.body?.trim() || (last.files > 1 ? `${last.files} files` : last.fileName ?? "File");
  if (last.mine) return `You: ${what}`;
  return kind === "group" && last.sender ? `${last.sender.split(" ")[0]}: ${what}` : what;
}

/** Text cut into plain parts and links. Only http(s) addresses become links. */
export function linkParts(text: string): { text: string; href?: string }[] {
  const out: { text: string; href?: string }[] = [];
  let at = 0;
  for (const m of text.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"']+/gi)) {
    let url = m[0].replace(/[.,;:!?]+$/, "");
    // A closing bracket belongs to the sentence unless the address opened one.
    while (url.endsWith(")") && url.split(")").length > url.split("(").length) url = url.slice(0, -1);
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ text: url, href: /^www\./i.test(url) ? `https://${url}` : url });
    at = m.index + url.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** Newest version of each message, in chat order. */
export function mergeMessages(have: ChatMessage[], got: ChatMessage[]): ChatMessage[] {
  if (!got.length) return have;
  const by = new Map(have.map((m) => [m.seq, m]));
  for (const m of got) if ((by.get(m.seq)?.rev ?? -1) < m.rev) by.set(m.seq, m);
  return [...by.values()].sort((a, b) => a.seq - b.seq);
}
