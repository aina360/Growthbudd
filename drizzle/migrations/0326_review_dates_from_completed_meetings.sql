-- Review dates from meetings already completed (2026-12-08).
--
-- A meeting entered as already completed (the New meeting form's record-only statuses, the Excel meeting import,
-- the Zoho meeting imports) never ran the completion automations, so the client's last / next review stayed where
-- they were: the client page's review cadence, the dashboards and the reports kept saying "review due" for a client
-- the RM had just met. The code now runs them (lib/review-meetings/complete.ts); this corrects what is on record.
--
-- The same rule as the code, FORWARD ONLY: a client (and every live member of their family, as a completed meeting
-- reviews the household) whose last review is older than their latest completed meeting takes that meeting as the
-- last review, and the next review one cadence after it - custom days, else the preset, else 180 days. A family
-- does the same with its own cadence (a first-meeting date keeps its fixed schedule; no cadence leaves no date).
-- Nothing reviewed more recently is touched, and a meeting dated in the future does not count. Idempotent.
-- investors and families force row-level security and this runs across firms, so it sets the platform flag.
SELECT set_config('app.is_platform_admin', 'true', true);

-- Each client's latest completed meeting, their own or a family member's (or one held for the family itself).
WITH held AS (
  SELECT m.tenant_id, m.investor_id, m.family_id, m.meeting_date
    FROM review_meetings m
   WHERE m.status = 'completed'
     AND m.meeting_date <= now()
),
own AS (
  SELECT investor_id AS id, max(meeting_date) AS reviewed FROM held WHERE investor_id IS NOT NULL GROUP BY investor_id
),
household AS (
  SELECT x.family_id, max(x.meeting_date) AS reviewed
    FROM (
      SELECT h.family_id, h.meeting_date FROM held h WHERE h.family_id IS NOT NULL
      UNION ALL
      SELECT o.family_id, h.meeting_date
        FROM held h JOIN investors o ON o.id = h.investor_id AND o.tenant_id = h.tenant_id
       WHERE o.family_id IS NOT NULL
    ) x
   GROUP BY x.family_id
),
latest AS (
  SELECT i.id, GREATEST(ow.reviewed, hh.reviewed) AS reviewed
    FROM investors i
    LEFT JOIN own ow ON ow.id = i.id
    LEFT JOIN household hh ON hh.family_id = i.family_id
   WHERE i.deleted_at IS NULL
     AND i.merged_into_id IS NULL
     AND (ow.reviewed IS NOT NULL OR hh.reviewed IS NOT NULL)
)
UPDATE investors i
   SET last_review_at = l.reviewed,
       next_review_at = CASE
         WHEN i.review_frequency_days > 0 THEN l.reviewed + make_interval(days => i.review_frequency_days)
         WHEN i.review_frequency = 'monthly' THEN l.reviewed + interval '1 month'
         WHEN i.review_frequency = 'quarterly' THEN l.reviewed + interval '3 months'
         WHEN i.review_frequency = 'half_yearly' THEN l.reviewed + interval '6 months'
         WHEN i.review_frequency = 'annual' THEN l.reviewed + interval '12 months'
         ELSE l.reviewed + interval '180 days'
       END,
       updated_at = now()
  FROM latest l
 WHERE i.id = l.id
   AND (i.last_review_at IS NULL OR i.last_review_at < l.reviewed);

-- Each family's latest completed meeting: with any live member, or held for the family.
WITH fam_latest AS (
  SELECT x.family_id AS id, max(x.meeting_date) AS reviewed
    FROM (
      SELECT m.family_id, m.meeting_date
        FROM review_meetings m
       WHERE m.status = 'completed' AND m.meeting_date <= now() AND m.family_id IS NOT NULL
      UNION ALL
      SELECT o.family_id, m.meeting_date
        FROM review_meetings m
        JOIN investors o ON o.id = m.investor_id AND o.tenant_id = m.tenant_id
       WHERE m.status = 'completed' AND m.meeting_date <= now()
         AND o.family_id IS NOT NULL AND o.deleted_at IS NULL AND o.merged_into_id IS NULL
    ) x
   GROUP BY x.family_id
),
cadence AS (
  SELECT f.id,
         CASE f.review_frequency
           WHEN 'monthly' THEN 1 WHEN 'quarterly' THEN 3 WHEN 'half_yearly' THEN 6 WHEN 'annual' THEN 12
         END AS months
    FROM families f
)
UPDATE families f
   SET last_review_at = fl.reviewed,
       next_review_at = CASE
         WHEN c.months IS NULL THEN NULL
         -- A first-meeting date is a fixed schedule: its first date after the review.
         WHEN f.first_meeting_date IS NOT NULL THEN (
           SELECT min(d) FROM generate_series(
             f.first_meeting_date::timestamptz,
             fl.reviewed + make_interval(months => c.months + 1),
             make_interval(months => c.months)) AS d
            WHERE d > fl.reviewed)
         ELSE fl.reviewed + make_interval(months => c.months)
       END,
       updated_at = now()
  FROM fam_latest fl
  JOIN cadence c ON c.id = fl.id
 WHERE f.id = fl.id
   AND (f.last_review_at IS NULL OR f.last_review_at < fl.reviewed);
