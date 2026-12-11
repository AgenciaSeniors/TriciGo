-- Real drivers approved without the five documents /drivers/[id] asks for to approve someone new
-- (TG-139). Read only. The list of types is REQUIRED_DOC_TYPES in apps/admin/src/app/drivers/[id]/page.tsx.
SELECT dp.id AS driver_profile_id, u.full_name, dp.approved_at, dp.last_heartbeat_at,
       count(d.document_type) AS verified,
       array_to_string(array_agg(r.type ORDER BY r.type) FILTER (WHERE d.document_type IS NULL), ', ') AS missing,
       (SELECT count(*) FROM public.rides ri WHERE ri.driver_id = dp.id AND ri.status = 'completed') AS completed_rides
FROM public.driver_profiles dp
JOIN public.users u ON u.id = dp.user_id
CROSS JOIN unnest(ARRAY['national_id', 'drivers_license', 'vehicle_registration', 'vehicle_photo', 'selfie']) AS r(type)
LEFT JOIN LATERAL (
  SELECT dd.document_type::text FROM public.driver_documents dd
  WHERE dd.driver_id = dp.id AND dd.document_type::text = r.type AND dd.is_verified LIMIT 1
) d ON true
WHERE dp.status = 'approved' AND u.is_test IS NOT TRUE
GROUP BY dp.id, u.full_name
HAVING count(d.document_type) < 5
ORDER BY completed_rides DESC, dp.approved_at;
