-- GoogleSQL for an isolated FCM export. Run in the exporting project with a DATE parameter @cohort_day.
-- Allow 24 hours for arrival and extra time for export. Return only aggregate SDK observations.
WITH per_installation AS (
  SELECT sdk_platform, app_name, message_id, instance_id,
         MIN(IF(event = 'MESSAGE_ACCEPTED', event_timestamp, NULL)) AS accepted_at,
         MIN(IF(event = 'MESSAGE_DELIVERED', event_timestamp, NULL)) AS delivered_at
  FROM `firebase_messaging.data`
  WHERE _PARTITIONTIME >= TIMESTAMP(@cohort_day)
    AND _PARTITIONTIME < TIMESTAMP(DATE_ADD(@cohort_day, INTERVAL 4 DAY))
    AND event IN ('MESSAGE_ACCEPTED', 'MESSAGE_DELIVERED')
    AND message_id != '' AND instance_id != ''
  GROUP BY sdk_platform, app_name, message_id, instance_id
)
SELECT sdk_platform, COUNT(*) AS accepted,
       COUNTIF(delivered_at BETWEEN accepted_at AND TIMESTAMP_ADD(accepted_at, INTERVAL 24 HOUR))
         AS confirmed_within_24h
FROM per_installation
WHERE DATE(accepted_at) = @cohort_day
GROUP BY sdk_platform
ORDER BY sdk_platform
