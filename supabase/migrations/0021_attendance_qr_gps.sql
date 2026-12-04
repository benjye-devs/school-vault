-- ---------------------------------------------------------------------------
-- QR code attendance and mandatory GPS verification.
--
-- Extends the existing attendance system with:
--  1. verification_method on attendance_records ('QR' | 'CODE') so every
--     successful check-in records how it was submitted.
--  2. attendance_qr_tokens: short-lived, rotating QR tokens tied to an
--     attendance session. Tokens expire after 30 seconds and are invalidated
--     when the underlying attendance code is revoked, expires, or the session
--     is finalized.
--  3. Mandatory GPS verification for every attendance submission (QR and CODE).
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- verification_method on attendance_records
-- ---------------------------------------------------------------------------
ALTER TABLE public.attendance_records
  ADD COLUMN IF NOT EXISTS verification_method text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'attendance_records_verification_method_check'
       AND conrelid = 'public.attendance_records'::regclass
  ) THEN
    ALTER TABLE public.attendance_records
      ADD CONSTRAINT attendance_records_verification_method_check
      CHECK (verification_method IS NULL OR verification_method IN ('QR', 'CODE'));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Rotating QR tokens for attendance check-in
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.attendance_qr_tokens (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id   uuid NOT NULL REFERENCES public.attendance_sessions(id) ON DELETE CASCADE,
  token_hash   text NOT NULL,
  expires_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  invalidated_at timestamptz
);

CREATE INDEX IF NOT EXISTS attendance_qr_tokens_session_idx
  ON public.attendance_qr_tokens (session_id);

CREATE INDEX IF NOT EXISTS attendance_qr_tokens_token_idx
  ON public.attendance_qr_tokens (token_hash);

CREATE INDEX IF NOT EXISTS attendance_qr_tokens_expires_idx
  ON public.attendance_qr_tokens (expires_at)
  WHERE invalidated_at IS NULL;

-- ---------------------------------------------------------------------------
-- Row Level Security for QR tokens
-- ---------------------------------------------------------------------------
ALTER TABLE public.attendance_qr_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS attendance_qr_tokens_select ON public.attendance_qr_tokens;
CREATE POLICY attendance_qr_tokens_select ON public.attendance_qr_tokens
  FOR SELECT USING (
    public.is_approved_user()
    AND (
      public.is_admin()
      OR (public.is_course_rep() AND public.is_representative_for(
        (SELECT course_id FROM public.attendance_sessions WHERE id = session_id)
      ))
      OR EXISTS (
        SELECT 1 FROM public.attendance_records r
        WHERE r.session_id = attendance_qr_tokens.session_id
          AND r.student_id = public.current_user_id()
      )
    )
  );

DROP POLICY IF EXISTS attendance_qr_tokens_insert ON public.attendance_qr_tokens;
CREATE POLICY attendance_qr_tokens_insert ON public.attendance_qr_tokens
  FOR INSERT WITH CHECK (
    public.current_user_id() IS NOT NULL
    AND (
      public.is_admin()
      OR (public.is_course_rep() AND public.is_representative_for(
        (SELECT course_id FROM public.attendance_sessions WHERE id = session_id)
      ))
    )
  );

DROP POLICY IF EXISTS attendance_qr_tokens_delete ON public.attendance_qr_tokens;
CREATE POLICY attendance_qr_tokens_delete ON public.attendance_qr_tokens
  FOR DELETE USING (
    public.current_user_id() IS NOT NULL
    AND (
      public.is_admin()
      OR (public.is_course_rep() AND public.is_representative_for(
        (SELECT course_id FROM public.attendance_sessions WHERE id = session_id)
      ))
    )
  );

GRANT SELECT, INSERT, DELETE ON public.attendance_qr_tokens TO classvault_app;

-- ---------------------------------------------------------------------------
-- Invalidate all QR tokens when a session is finalized or its code changes.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.invalidate_session_qr_tokens(p_session_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE public.attendance_qr_tokens
     SET invalidated_at = clock_timestamp()
   WHERE session_id = p_session_id
     AND invalidated_at IS NULL;
END $$;

GRANT EXECUTE ON FUNCTION public.invalidate_session_qr_tokens(uuid) TO classvault_app;

CREATE OR REPLACE FUNCTION public.invalidate_attendance_qr_tokens_on_session_change()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.attendance_code_hash IS DISTINCT FROM OLD.attendance_code_hash
     OR NEW.attendance_code_revoked_at IS DISTINCT FROM OLD.attendance_code_revoked_at
     OR NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM public.invalidate_session_qr_tokens(NEW.id);
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.invalidate_attendance_qr_tokens_on_session_change() FROM PUBLIC;

DROP TRIGGER IF EXISTS attendance_sessions_qr_token_invalidation
  ON public.attendance_sessions;
CREATE TRIGGER attendance_sessions_qr_token_invalidation
  AFTER UPDATE OF attendance_code_hash, attendance_code_revoked_at, status
  ON public.attendance_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.invalidate_attendance_qr_tokens_on_session_change();

-- ---------------------------------------------------------------------------
-- Generate a short-lived QR token for an attendance session.
--
-- The raw token is generated with a cryptographically secure random source in
-- the application. Only its SHA-256 hash is sent to this function, so the raw
-- token never enters the database or SQL logs. Returns the expiry timestamp.
--
-- A token is valid for 30 seconds and can be used by every enrolled student
-- during that window. Generating a replacement immediately invalidates the
-- previous token.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.generate_attendance_qr_token(uuid, integer);

CREATE OR REPLACE FUNCTION public.generate_attendance_qr_token(
  p_session_id uuid,
  p_token_hash text,
  p_ttl_seconds integer DEFAULT 30
) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_course_id uuid;
  v_status public.attendance_session_status;
  v_has_code boolean;
  v_revoked_at timestamptz;
  v_check_in_deadline timestamptz;
  v_expires_at timestamptz;
BEGIN
  SELECT course_id, status,
         attendance_code_hash IS NOT NULL,
         attendance_code_revoked_at,
         COALESCE(attendance_late_deadline, attendance_code_expires_at)
    INTO v_course_id, v_status, v_has_code, v_revoked_at, v_check_in_deadline
    FROM public.attendance_sessions
   WHERE id = p_session_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'attendance session not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_status <> 'draft' THEN
    RAISE EXCEPTION 'a finalized session cannot generate a QR code' USING ERRCODE = 'P0001';
  END IF;

  IF NOT public.can_manage_course_attendance(v_course_id) THEN
    RAISE EXCEPTION 'you cannot manage attendance for that course' USING ERRCODE = '42501';
  END IF;

  IF NOT v_has_code
     OR v_revoked_at IS NOT NULL
     OR v_check_in_deadline IS NULL
     OR clock_timestamp() > v_check_in_deadline THEN
    RAISE EXCEPTION 'the attendance code is not active' USING ERRCODE = 'P0001';
  END IF;

  IF p_token_hash IS NULL OR length(p_token_hash) <> 64 THEN
    RAISE EXCEPTION 'invalid token hash' USING ERRCODE = '22023';
  END IF;

  IF p_ttl_seconds < 1 OR p_ttl_seconds > 300 THEN
    RAISE EXCEPTION 'invalid QR token lifetime' USING ERRCODE = '22023';
  END IF;

  -- A new QR token replaces the previous one for this session.
  PERFORM public.invalidate_session_qr_tokens(p_session_id);

  v_expires_at := clock_timestamp() + (p_ttl_seconds || ' seconds')::interval;

  INSERT INTO public.attendance_qr_tokens (session_id, token_hash, expires_at)
  VALUES (p_session_id, p_token_hash, v_expires_at);

  RETURN v_expires_at;
END $$;

REVOKE ALL ON FUNCTION public.generate_attendance_qr_token(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.generate_attendance_qr_token(uuid, text, integer) TO classvault_app;

-- ---------------------------------------------------------------------------
-- Validate a QR token hash. Returns the session_id if the token is current.
--
-- Validation deliberately does not consume the token: one displayed QR code
-- must work for every student in the room during its 30-second lifetime.
-- Duplicate attendance is prevented by the unique (session_id, student_id)
-- constraint on attendance_records.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_attendance_qr_token(p_token_hash text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_session_id uuid;
BEGIN
  IF p_token_hash IS NULL OR length(p_token_hash) <> 64 THEN
    RAISE EXCEPTION 'invalid or expired QR token' USING ERRCODE = 'P0001';
  END IF;

  SELECT session_id INTO v_session_id
    FROM public.attendance_qr_tokens
   WHERE token_hash = p_token_hash
     AND invalidated_at IS NULL
     AND expires_at > clock_timestamp()
   ORDER BY created_at DESC
   LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid or expired QR token' USING ERRCODE = 'P0001';
  END IF;

  RETURN v_session_id;
END $$;

REVOKE ALL ON FUNCTION public.validate_attendance_qr_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validate_attendance_qr_token(text) TO classvault_app;

-- ---------------------------------------------------------------------------
-- submit_attendance_qr: QR-based check-in with mandatory GPS verification.
-- Every submission passes through the same validation sequence:
--   1. QR token valid and unexpired
--   2. Session active (draft, not revoked, not expired)
--   3. Student active, approved, enrolled
--   4. GPS coordinates valid, accuracy within limit
--   5. Student within geofence
--   6. No duplicate attendance (UNIQUE session_id + student_id)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_attendance_qr(
  p_token_hash text,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_meters double precision
) RETURNS public.attendance_record_status
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_session public.attendance_sessions%ROWTYPE;
  v_session_id uuid;
  v_now timestamptz;
  v_status public.attendance_record_status;
  v_distance double precision;
  v_verification_status text := 'not_required';
  v_suspicious boolean := false;
  v_updated integer;
BEGIN
  IF public.current_user_role() IS DISTINCT FROM 'student' THEN
    RAISE EXCEPTION 'only students can check in' USING ERRCODE = '42501';
  END IF;

  -- 1. Validate the current QR token hash.
  v_session_id := public.validate_attendance_qr_token(p_token_hash);

  -- 2. Load the session and verify it is active.
  SELECT * INTO v_session
    FROM public.attendance_sessions
   WHERE id = v_session_id
    FOR UPDATE;

  IF NOT FOUND
     OR v_session.status <> 'draft'
     OR v_session.attendance_code_hash IS NULL
     OR v_session.attendance_code_revoked_at IS NOT NULL THEN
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

  -- 3. Student must be active, approved.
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

  -- 4. Mandatory GPS verification for every submission.
  IF v_session.location_latitude IS NULL THEN
    RAISE EXCEPTION 'session has no classroom location configured' USING ERRCODE = 'P0001';
  END IF;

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

  -- 5. Enrollment check.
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

  -- 6. Geofence distance (server-side only).
  v_distance := public.attendance_distance_meters(
    v_session.location_latitude,
    v_session.location_longitude,
    p_latitude,
    p_longitude
  );

  IF v_distance > v_session.permitted_radius_meters THEN
    RAISE EXCEPTION 'outside attendance area' USING ERRCODE = 'P0001';
  END IF;

  v_suspicious := p_accuracy_meters >= 20
                  OR v_distance > (v_session.permitted_radius_meters * 0.8);
  v_verification_status := CASE WHEN v_suspicious THEN 'flagged' ELSE 'verified' END;

  -- 7. Insert or update the attendance record (duplicate prevention via UNIQUE constraint).
  PERFORM set_config('app.attendance_checkin', '1', true);
  INSERT INTO public.attendance_records (
    session_id,
    student_id,
    status,
    distance_from_session_meters,
    reported_accuracy_meters,
    location_verified_at,
    verification_status,
    verification_method
  )
  VALUES (
    v_session_id,
    public.current_user_id(),
    'pending',
    v_distance,
    p_accuracy_meters,
    clock_timestamp(),
    v_verification_status,
    'QR'
  )
  ON CONFLICT (session_id, student_id) DO NOTHING;

  -- Write verified metadata to any existing pending row as well.
  UPDATE public.attendance_records
     SET distance_from_session_meters = v_distance,
         reported_accuracy_meters = p_accuracy_meters,
         location_verified_at = clock_timestamp(),
         verification_status = v_verification_status,
         verification_method = 'QR'
   WHERE session_id = v_session_id
     AND student_id = public.current_user_id()
     AND status = 'pending';

  -- 8. Determine present vs late.
  v_status := CASE
    WHEN v_now <= v_session.attendance_code_expires_at THEN 'present'
    ELSE 'late'
  END;

  UPDATE public.attendance_records
     SET status = v_status
   WHERE session_id = v_session_id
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
      v_session_id::text,
      jsonb_build_object(
        'distanceMeters', round(v_distance::numeric, 2),
        'accuracyMeters', p_accuracy_meters,
        'permittedRadiusMeters', v_session.permitted_radius_meters,
        'verificationMethod', 'QR'
      ),
      public.current_user_id()
    );
  END IF;

  RETURN v_status;
END $$;

REVOKE ALL ON FUNCTION public.submit_attendance_qr(text, double precision, double precision, double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_attendance_qr(text, double precision, double precision, double precision) TO classvault_app;

-- ---------------------------------------------------------------------------
-- submit_attendance_code: make GPS mandatory for every submission.
-- Previously GPS was skipped when the session had no location. Now every
-- attendance submission requires a configured classroom location and a valid
-- GPS fix within the geofence.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_attendance_code(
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

  -- Mandatory GPS for every submission.
  IF v_session.location_latitude IS NULL THEN
    RAISE EXCEPTION 'session has no classroom location configured' USING ERRCODE = 'P0001';
  END IF;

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

  v_suspicious := p_accuracy_meters >= 20
                  OR v_distance > (v_session.permitted_radius_meters * 0.8);
  v_verification_status := CASE WHEN v_suspicious THEN 'flagged' ELSE 'verified' END;

  PERFORM set_config('app.attendance_checkin', '1', true);
  INSERT INTO public.attendance_records (
    session_id,
    student_id,
    status,
    distance_from_session_meters,
    reported_accuracy_meters,
    location_verified_at,
    verification_status,
    verification_method
  )
  VALUES (
    p_session_id,
    public.current_user_id(),
    'pending',
    v_distance,
    p_accuracy_meters,
    clock_timestamp(),
    v_verification_status,
    'CODE'
  )
  ON CONFLICT (session_id, student_id) DO NOTHING;

  UPDATE public.attendance_records
     SET distance_from_session_meters = v_distance,
         reported_accuracy_meters = p_accuracy_meters,
         location_verified_at = clock_timestamp(),
         verification_status = v_verification_status,
         verification_method = 'CODE'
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
        'permittedRadiusMeters', v_session.permitted_radius_meters,
        'verificationMethod', 'CODE'
      ),
      public.current_user_id()
    );
  END IF;

  RETURN v_status;
END $$;

REVOKE ALL ON FUNCTION public.submit_attendance_code(uuid, text, double precision, double precision, double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_attendance_code(uuid, text, double precision, double precision, double precision) TO classvault_app;
