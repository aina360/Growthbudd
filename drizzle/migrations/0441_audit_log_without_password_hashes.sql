-- Password hashes and other sign-in secrets out of the audit log (every firm, 2026-12-31).
--
-- Editing, removing or restoring a team member logged the whole user row, password hash and 2-step
-- key included. lib/audit.ts now leaves them out (lib/strip-secrets.ts); this takes them out of the
-- rows already written. Only those fields go: who did what, when, and every other value stay.
-- A payload over 4 KB was kept as the first part of its text ("preview"), so that text is cleaned too.
-- Firm by firm, on (tenant_id, entity_type), so it reads user rows only. Safe to run again.

SELECT set_config('app.is_platform_admin', 'true', true);
SET LOCAL statement_timeout = 0;

CREATE FUNCTION pg_temp.without_secrets(j jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(j) <> 'object' THEN j
    WHEN j ? 'preview' THEN jsonb_set(j, '{preview}', to_jsonb(regexp_replace(j->>'preview',
      '"(passwordHash|password_hash|twoFaSecret|two_fa_secret|twoFaBackupCodes|two_fa_backup_codes)":("[^"]*("|$)|\[[^\]]*(\]|$))',
      '"\1":null', 'g')))
    ELSE j - ARRAY['passwordHash','password_hash','twoFaSecret','two_fa_secret','twoFaBackupCodes','two_fa_backup_codes'] END
$$;

DO $$
DECLARE t uuid;
BEGIN
  FOR t IN SELECT id FROM tenants LOOP
    UPDATE audit_log a
       SET before = pg_temp.without_secrets(a.before),
           after  = pg_temp.without_secrets(a.after),
           meta   = pg_temp.without_secrets(a.meta)
     WHERE a.tenant_id = t AND a.entity_type = 'user'
       AND concat(a.before::text, a.after::text, a.meta::text)
           ~ 'password_?[hH]ash|two_?[fF]a_?([sS]ecret|[bB]ackup)';
  END LOOP;
END $$;
