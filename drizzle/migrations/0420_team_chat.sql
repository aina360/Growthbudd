-- Team Chat (2026-12-26): people of one firm write to each other, one to one or
-- in groups, and send files. Nobody outside a chat reads it, the owner included;
-- that rule is lib/chat/service.ts, these policies keep firms apart.

CREATE TABLE IF NOT EXISTS chat_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  kind text NOT NULL,
  -- A group's name; a one-to-one chat shows the other person's.
  name text,
  -- The two people of a one-to-one chat, so a pair has only one.
  direct_key text,
  -- Counts every change in this chat. Taking the next number locks the row, so
  -- numbers are committed in order and "after N" never misses a message.
  rev integer NOT NULL DEFAULT 0,
  last_seq integer NOT NULL DEFAULT 0,
  last_message_at timestamptz,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_rooms_kind CHECK (kind IN ('direct', 'group')),
  CONSTRAINT chat_rooms_shape CHECK ((kind = 'direct') = (direct_key IS NOT NULL) AND (kind = 'direct' OR name IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS chat_rooms_direct_once ON chat_rooms (tenant_id, direct_key) WHERE direct_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS chat_members (
  room_id uuid NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  is_admin boolean NOT NULL DEFAULT false,
  muted boolean NOT NULL DEFAULT false,
  last_read_seq integer NOT NULL DEFAULT 0,
  -- The "X added you" line, which counts as unread for this person.
  joined_seq integer NOT NULL DEFAULT 0,
  left_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);
CREATE INDEX IF NOT EXISTS chat_members_user_idx ON chat_members (tenant_id, user_id) WHERE left_at IS NULL;

CREATE TABLE IF NOT EXISTS chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  room_id uuid NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  -- Its place in the chat, and the room's rev when it last changed.
  seq integer NOT NULL,
  rev integer NOT NULL,
  kind text NOT NULL DEFAULT 'text',
  sender_id uuid REFERENCES users(id),
  body text,
  reply_to_id uuid REFERENCES chat_messages(id) ON DELETE SET NULL,
  -- Made by the sender's screen: the same message sent twice is stored once.
  client_key text,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_messages_kind CHECK (kind IN ('text', 'system')),
  CONSTRAINT chat_messages_seq UNIQUE (room_id, seq)
);
CREATE INDEX IF NOT EXISTS chat_messages_rev_idx ON chat_messages (room_id, rev);
CREATE UNIQUE INDEX IF NOT EXISTS chat_messages_client_key ON chat_messages (room_id, sender_id, client_key) WHERE client_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS chat_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  message_id uuid NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  content_type text NOT NULL,
  size_bytes bigint NOT NULL,
  storage_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_files_message_idx ON chat_files (message_id);

ALTER TABLE chat_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_rooms FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON chat_rooms;
CREATE POLICY tenant_isolation ON chat_rooms
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE chat_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_members FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON chat_members;
CREATE POLICY tenant_isolation ON chat_members
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_messages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON chat_messages;
CREATE POLICY tenant_isolation ON chat_messages
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE chat_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_files FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON chat_files;
CREATE POLICY tenant_isolation ON chat_files
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

-- "Use team chat" (chat.use) is a permission every role has. A custom permission
-- list is an allow-list (lib/auth/rbac.ts), so people on one get it added here, as
-- 0355 and 0394 did; the owner unticks it where it should not be. Nobody is signed
-- out: a session carries its list, so they see the chat from their next sign-in.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE users
   SET permissions = permissions || '["chat.use"]'::jsonb
 WHERE permissions IS NOT NULL
   AND jsonb_typeof(permissions) = 'array'
   AND jsonb_array_length(permissions) > 0
   AND NOT permissions ? 'chat.use'
   AND NOT ('investor' = ANY(roles));
