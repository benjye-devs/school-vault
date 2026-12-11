-- ---------------------------------------------------------------------------
-- Make QR attendance tokens valid for the full open attendance session.
--
-- The previous implementation expired QR tokens after 30 seconds and required
-- clients to regenerate them continuously. That caused valid scans to fail
-- during an open session. The attendance session itself (draft + active,
-- non-revoked attendance code within the session check-in window) is the
-- source of truth for whether check-in is open.
--
-- This migration keeps the same token storage/validation model and all
-- existing attendance security checks. It only changes QR token lifetime so a
-- token remains valid until the session check-in window closes. Existing
-- triggers still invalidate tokens immediately on revocation/finalization/code
-- replacement.
-- ---------------------------------------------------------------------------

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

  -- Keep signature compatibility for existing callers; QR validity is tied to
  -- the attendance session window, not a fixed short client timer.
  IF p_ttl_seconds IS NOT NULL AND (p_ttl_seconds < 1 OR p_ttl_seconds > 86400) THEN
    RAISE EXCEPTION 'invalid QR token lifetime' USING ERRCODE = '22023';
  END IF;

  -- A new QR token replaces the previous one for this session.
  PERFORM public.invalidate_session_qr_tokens(p_session_id);

  v_expires_at := v_check_in_deadline;

  INSERT INTO public.attendance_qr_tokens (session_id, token_hash, expires_at)
  VALUES (p_session_id, p_token_hash, v_expires_at);

  RETURN v_expires_at;
END $$;

REVOKE ALL ON FUNCTION public.generate_attendance_qr_token(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.generate_attendance_qr_token(uuid, text, integer) TO classvault_app;

COMMENT ON FUNCTION public.generate_attendance_qr_token(uuid, text, integer)
  IS 'Generates a QR attendance token that remains valid until the attendance session check-in window closes (or until revoked/finalized/replaced).';
