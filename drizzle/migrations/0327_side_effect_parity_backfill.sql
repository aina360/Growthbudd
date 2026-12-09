-- Records left behind by write paths that skipped their side effects (2026-12-08 audit; the code paths are fixed).
--
-- 1. A client with a review frequency but no next review date. Client create and the client import stored the
--    frequency without the date the client page derives from it, so the client was never "review due" anywhere
--    (every review figure needs next_review_at). The date is the client page's rule: one cadence after the last
--    review, else after onboarding, else after the record was created. Live clients only; a date already set is
--    never touched.
-- 2. An expected inflow still "expected" for an opportunity that was LOST. Closing it never cancelled the money it
--    waited for, so the inflow stayed in the future-AUM pipeline and its reminder stayed open. The inflow and its
--    open reminder are cancelled, as deleting the opportunity already did. A won opportunity keeps its inflow.
-- 3. A feedback ticket (closed the moment it arrives) with no resolved date: its TAT kept growing on the
--    service-request list. Resolved and responded when it was created, which is when it was closed.
--
-- Idempotent. These tables force row-level security and this runs across firms, so it sets the platform flag.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE investors i
   SET next_review_at = COALESCE(i.last_review_at, i.onboarded_at::timestamptz, i.created_at) + CASE
         WHEN i.review_frequency_days > 0 THEN make_interval(days => i.review_frequency_days)
         WHEN i.review_frequency = 'monthly' THEN interval '1 month'
         WHEN i.review_frequency = 'quarterly' THEN interval '3 months'
         WHEN i.review_frequency = 'half_yearly' THEN interval '6 months'
         ELSE interval '12 months'
       END,
       updated_at = now()
 WHERE i.next_review_at IS NULL
   AND (i.review_frequency_days > 0 OR i.review_frequency IN ('monthly', 'quarterly', 'half_yearly', 'annual'))
   AND i.deleted_at IS NULL
   AND i.merged_into_id IS NULL
   AND COALESCE(i.status, 'active') NOT IN ('closed', 'exited');

UPDATE tasks t
   SET status = 'cancelled', updated_at = now()
  FROM client_opportunities o
  JOIN expected_inflows e ON e.id = o.expected_inflow_id AND e.tenant_id = o.tenant_id
 WHERE o.status = 'lost'
   AND e.status IN ('expected', 'confirmed')
   AND t.id = e.reminder_task_id
   AND t.tenant_id = e.tenant_id
   AND t.status IN ('open', 'in_progress', 'blocked');

UPDATE expected_inflows e
   SET status = 'cancelled', updated_at = now()
  FROM client_opportunities o
 WHERE o.expected_inflow_id = e.id
   AND o.tenant_id = e.tenant_id
   AND o.status = 'lost'
   AND e.status IN ('expected', 'confirmed');

UPDATE service_requests
   SET resolved_at = created_at,
       responded_at = COALESCE(responded_at, created_at),
       updated_at = now()
 WHERE type = 'feedback'
   AND status = 'closed'
   AND resolved_at IS NULL;
