-- Secure GPS-based attendance verification.
--
-- New sessions may carry an official classroom location and a permitted
-- radius. Student check-in coordinates are validated server-side and are
-- intentionally NOT retained: only the computed distance, reported accuracy,
-- verification time and review status are stored.
--
-- Sessions without a configured location remain legacy code-only sessions so
-- existing historical data and manual registers keep working.

ALTER TABLE public.attendance_sessions
  ADD COLUMN IF NOT EXISTS location_latitude double precision,
  ADD COLUMN IF NOT EXISTS location_longitude double precision,
  ADD COLUMN IF NOT EXISTS location_accuracy_meters double precision,
  ADD COLUMN IF NOT EXISTS permitted_radius_meters integer;

ALTER TABLE public.attendance_records
  ADD COLUMN IF NOT EXISTS distance_from_session_meters double precision,
  ADD COLUMN IF NOT EXISTS reported_accuracy_meters double precision,
  ADD COLUMN IF NOT EXISTS location_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'not_required';

-- A geofence is all-or-nothing. Accuracy is capped at the same 30m threshold
-- used during student check-in, so uncertain classroom locations cannot be
-- confirmed by a representative either.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'attendance_sessions_location_shape_check'
       AND conrelid = 'public.attendance_sessions'::regclass
  ) THEN
    ALTER TABLE public.attendance_sessions
      ADD CONSTRAINT attendance_sessions_location_shape_check CHECK (
        (
          location_latitude IS NULL
          AND location_longitude IS NULL
          AND location_accuracy_meters IS NULL
          AND permitted_radius_meters IS NULL
        )
        OR (
          location_latitude IS NOT NULL
          AND location_longitude IS NOT NULL
          AND location_accuracy_meters IS NOT NULL
          AND permitted_radius_meters IS NOT NULL
          AND location_latitude BETWEEN -90 AND 90
          AND location_longitude BETWEEN -180 AND 180
          AND location_accuracy_meters >= 0
          AND location_accuracy_meters <= 30
          AND permitted_radius_meters BETWEEN 1 AND 1000
        )
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'attendance_records_verification_shape_check'
       AND conrelid = 'public.attendance_records'::regclass
  ) THEN
    ALTER TABLE public.attendance_records
      ADD CONSTRAINT attendance_records_verification_shape_check CHECK (
        (
          verification_status = 'not_required'
          AND distance_from_session_meters IS NULL
          AND reported_accuracy_meters IS NULL
          AND location_verified_at IS NULL
        )
        OR (
          verification_status IN ('verified', 'flagged')
          AND distance_from_session_meters IS NOT NULL
          AND distance_from_session_meters >= 0
          AND reported_accuracy_meters IS NOT NULL
          AND reported_accuracy_meters >= 0
          AND location_verified_at IS NOT NULL
        )
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS attendance_records_flagged_idx
  ON public.attendance_records (session_id)
  WHERE verification_status = 'flagged';

-- ---------------------------------------------------------------------------
-- Server-side distance calculation. Never expose a client-computed distance.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.attendance_distance_meters(
  p_from_latitude double precision,
  p_from_longitude double precision,
  p_to_latitude double precision,
  p_to_longitude double precision
) RETURNS double precision
LANGUAGE sql IMMUTABLE STRICT SET search_path = public, pg_temp AS $$
  SELECT 2 * 6371008.8 * asin(sqrt(
    pow(sin(radians(p_to_latitude - p_from_latitude) / 2), 2)
    + cos(radians(p_from_latitude)) * cos(radians(p_to_latitude))
      * pow(sin(radians(p_to_longitude - p_from_longitude) / 2), 2)
  ));
$$;

REVOKE ALL ON FUNCTION public.attendance_distance_meters(
  double precision, double precision, double precision, double precision
) FROM PUBLIC;

-- Replace the old 2-argument RPC. Leaving it in place would let an old client
-- bypass geofencing entirely.
DROP FUNCTION IF EXISTS public.submit_attendance_code(uuid, text);

CREATE FUNCTION public.submit_attendance_code(
  p_session_id uuid,
  p_verified_hash text,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_meters double precision
) RETURNS public.attendance_record_status
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_session public.attendance_sessions%ROWTYPE;
  v_now timestamptz;
  v_status public.attendance_record_status;
  v_distance double precision := NULL;
  v_verification_status text := 'not_required';
  v_suspicious boolean := false;
  v_updated integer;
BEGIN
  IF public.current_user_role() IS DISTINCT FROM 'student' THEN
    RAISE EXCEPTION 'only students can check in' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_session
    FROM public.attendance_sessions
   WHERE id = p_session_id
   FOR UPDATE;

  IF NOT FOUND
     OR v_session.status <> 'draft'
     OR v_session.attendance_code_hash IS NULL
     OR v_session.attendance_code_hash <> p_verified_hash THEN
    RAISE EXCEPTION 'session no longer available' USING ERRCODE = 'P0001';
  END IF;

  IF v_session.attendance_code_revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'session no longer available' USING ERRCODE = 'P0001';
  END IF;

  v_now := clock_timestamp();
  IF v_now > v_session.attendance_code_expires_at
     AND (
       v_session.attendance_late_deadline IS NULL
       OR v_now > v_session.attendance_late_deadline
     ) THEN
    RAISE EXCEPTION 'session no longer available' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.profiles p
     WHERE p.id = public.current_user_id()
       AND p.role = 'student'
       AND p.account_status = 'active'
       AND p.registration_status = 'approved'
  ) THEN
    RAISE EXCEPTION 'only active, approved students can check in' USING ERRCODE = '42501';
  END IF;

  IF v_session.location_latitude IS NOT NULL THEN
    IF p_latitude IS NULL OR p_longitude IS NULL THEN
      RAISE EXCEPTION 'location unavailable' USING ERRCODE = 'P0001';
    END IF;

    IF p_latitude < -90 OR p_latitude > 90
       OR p_longitude < -180 OR p_longitude > 180 THEN
      RAISE EXCEPTION 'invalid location coordinates' USING ERRCODE = 'P0001';
    END IF;

    IF p_accuracy_meters IS NULL OR p_accuracy_meters < 0 OR p_accuracy_meters > 30 THEN
      RAISE EXCEPTION 'poor GPS accuracy' USING ERRCODE = 'P0001';
    END IF;

    IF NOT EXISTS (
      SELECT 1
        FROM public.course_enrollments e
       WHERE e.course_id = v_session.course_id
         AND e.student_id = public.current_user_id()
         AND e.enrolled_on <= v_session.session_date
         AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= v_session.session_date)
    ) THEN
      RAISE EXCEPTION 'student not enrolled in this course' USING ERRCODE = '42501';
    END IF;

    v_distance := public.attendance_distance_meters(
      v_session.location_latitude,
      v_session.location_longitude,
      p_latitude,
      p_longitude
    );

    IF v_distance > v_session.permitted_radius_meters THEN
      RAISE EXCEPTION 'outside attendance area' USING ERRCODE = 'P0001';
    END IF;

    -- A near-boundary fix or a weak-but-acceptable fix is still recorded, but
    -- is marked for representative review instead of being silently trusted.
    v_suspicious := p_accuracy_meters >= 20
                    OR v_distance > (v_session.permitted_radius_meters * 0.8);
    v_verification_status := CASE WHEN v_suspicious THEN 'flagged' ELSE 'verified' END;
  END IF;

  PERFORM set_config('app.attendance_checkin', '1', true);
  INSERT INTO public.attendance_records (
    session_id,
    student_id,
    status,
    distance_from_session_meters,
    reported_accuracy_meters,
    location_verified_at,
    verification_status
  )
  VALUES (
    p_session_id,
    public.current_user_id(),
    'pending',
    v_distance,
    p_accuracy_meters,
    CASE WHEN v_distance IS NULL THEN NULL ELSE clock_timestamp() END,
    v_verification_status
  )
  ON CONFLICT (session_id, student_id) DO NOTHING;

  -- Session creation seeds pending records, so the insert above often conflicts.
  -- Always write the verified metadata to the existing pending row as well.
  UPDATE public.attendance_records
     SET distance_from_session_meters = v_distance,
         reported_accuracy_meters = p_accuracy_meters,
         location_verified_at = CASE WHEN v_distance IS NULL THEN NULL ELSE clock_timestamp() END,
         verification_status = v_verification_status
   WHERE session_id = p_session_id
     AND student_id = public.current_user_id()
     AND status = 'pending';

  v_status := CASE
    WHEN v_now <= v_session.attendance_code_expires_at THEN 'present'
    ELSE 'late'
  END;

  UPDATE public.attendance_records
     SET status = v_status
   WHERE session_id = p_session_id
     AND student_id = public.current_user_id()
     AND status = 'pending';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  PERFORM set_config('app.attendance_checkin', '', true);

  IF v_updated = 0 THEN
    RAISE EXCEPTION 'attendance already submitted' USING ERRCODE = '23505';
  END IF;

  IF v_suspicious THEN
    PERFORM public.write_audit(
      'attendance.location_flagged',
      'attendance_record',
      p_session_id::text,
      jsonb_build_object(
        'distanceMeters', round(v_distance::numeric, 2),
        'accuracyMeters', p_accuracy_meters,
        'permittedRadiusMeters', v_session.permitted_radius_meters
      ),
      public.current_user_id()
    );
  END IF;

  RETURN v_status;
END $$;

REVOKE ALL ON FUNCTION public.submit_attendance_code(uuid, text, double precision, double precision, double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_attendance_code(uuid, text, double precision, double precision, double precision) TO classvault_app;

-- The student lookup returns only non-sensitive verification facts. It never
-- returns the official coordinates, and geofenced sessions are scoped to
-- students enrolled on the session date.
DROP FUNCTION IF EXISTS public.get_attendance_code_for_checkin(uuid);

CREATE FUNCTION public.get_attendance_code_for_checkin(p_session_id uuid)
RETURNS TABLE (
  attendance_code_hash text,
  attendance_code_salt text,
  attendance_code_expires_at timestamptz,
  attendance_late_deadline timestamptz,
  attendance_code_revoked_at timestamptz,
  status public.attendance_session_status,
  record_status public.attendance_record_status,
  location_required boolean,
  permitted_radius_meters integer
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF public.current_user_role() IS DISTINCT FROM 'student' THEN
    RAISE EXCEPTION 'only students can check in' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT s.attendance_code_hash,
         s.attendance_code_salt,
         s.attendance_code_expires_at,
         s.attendance_late_deadline,
         s.attendance_code_revoked_at,
         s.status,
         COALESCE(r.status, 'pending'::public.attendance_record_status),
         (s.location_latitude IS NOT NULL),
         s.permitted_radius_meters
    FROM public.attendance_sessions s
    JOIN public.profiles p
      ON p.id = public.current_user_id()
     AND p.role = 'student'
     AND p.account_status = 'active'
     AND p.registration_status = 'approved'
    LEFT JOIN public.attendance_records r
      ON r.session_id = s.id
     AND r.student_id = p.id
   WHERE s.id = p_session_id
     AND s.attendance_code_hash IS NOT NULL
     AND (
       s.location_latitude IS NULL
       OR EXISTS (
         SELECT 1
           FROM public.course_enrollments e
          WHERE e.course_id = s.course_id
            AND e.student_id = p.id
            AND e.enrolled_on <= s.session_date
            AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= s.session_date)
       )
     );
END $$;

REVOKE ALL ON FUNCTION public.get_attendance_code_for_checkin(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_attendance_code_for_checkin(uuid) TO classvault_app;
