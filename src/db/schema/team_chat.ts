/**
 * Team Chat (migration 0420) — chats between the people of one firm. Not the
 * assistant's chats (ai_chats) and not WhatsApp with clients (communications).
 * Read and write only through lib/chat/service.ts, which checks membership.
 */

import { bigint, boolean, integer, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { tenants } from "./tenants";
import { users } from "./users";

export const chatRooms = pgTable("chat_rooms", {
  id,
  tenantId: tenantId.references(() => tenants.id),
  kind: text("kind", { enum: ["direct", "group"] }).notNull(),
  name: text("name"),
  directKey: text("direct_key"),
  /** Counts every change; taking the next number locks the row. */
  rev: integer("rev").notNull().default(0),
  lastSeq: integer("last_seq").notNull().default(0),
  lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id),
  ...timestamps,
});

export const chatMembers = pgTable(
  "chat_members",
  {
    roomId: uuid("room_id").notNull().references(() => chatRooms.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    tenantId: tenantId.references(() => tenants.id),
    isAdmin: boolean("is_admin").notNull().default(false),
    muted: boolean("muted").notNull().default(false),
    lastReadSeq: integer("last_read_seq").notNull().default(0),
    /** The "X added you" line, which counts as unread for this person. */
    joinedSeq: integer("joined_seq").notNull().default(0),
    leftAt: timestamp("left_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.roomId, t.userId] }) }),
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    roomId: uuid("room_id").notNull().references(() => chatRooms.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    rev: integer("rev").notNull(),
    kind: text("kind", { enum: ["text", "system"] }).notNull().default("text"),
    senderId: uuid("sender_id").references(() => users.id),
    body: text("body"),
    replyToId: uuid("reply_to_id"),
    clientKey: text("client_key"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({ place: unique("chat_messages_seq").on(t.roomId, t.seq) }),
);

export const chatFiles = pgTable("chat_files", {
  id,
  tenantId: tenantId.references(() => tenants.id),
  messageId: uuid("message_id").notNull().references(() => chatMessages.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
  storageKey: text("storage_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
