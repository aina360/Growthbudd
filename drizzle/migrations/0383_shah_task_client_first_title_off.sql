-- Shah Financial Services (ARN-173086), 2026-12-18: the "client's name before the task
-- subject" display (migration 0381, feature flag taskClientFirstTitle) was taken back out.
-- This clears the firm's override key so nothing stale is left. 0381 stays as applied
-- history. Idempotent; no task data is touched.

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = s.feature_flags_override - 'taskClientFirstTitle'
 WHERE s.feature_flags_override ? 'taskClientFirstTitle';
