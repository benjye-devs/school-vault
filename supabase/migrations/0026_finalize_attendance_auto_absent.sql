-- ---------------------------------------------------------------------------
-- Atomic attendance session finalization with automatic ABSENT marking
--
-- Whenever an authorized course representative or administrator finalizes an
-- attendance session (manual, code-based, or QR-based), every active approved
-- student enrolled in the course on the session date who does not already have
-- a non-pending attendance record is automatically marked ABSENT.
--
-- Properties:
--  - Atomic & race-safe: locks the attendance_sessions row FOR UPDATE.
--  - Idempotent: calling finalize on an already-finalized session returns the
--    existing counts with auto_absent_count = 0 and already_finalized = true.
--  - Preserves all existing PRESENT, LATE, and explicit ABSENT records.
--  - Enforces public.can_manage_course_attendance(course_id).
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.finalize_attendance_session(p_session_id uuid)
RETURNS TABLE (
  already_finalized boolean,
  total_enrolled integer,
  present_count integer,
  late_count integer,
  absent_count integer,
  auto_absent_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid;
  v_course_id uuid;
  v_session_date date;
  v_status text;
  v_inserted integer := 0;
  v_updated integer := 0;
  v_total integer := 0;
  v_present integer := 0;
  v_late integer := 0;
  v_absent integer := 0;
BEGIN
  v_actor_id := public.current_user_id();
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'authentication required to finalize attendance'
      USING ERRCODE = '42501';
  END IF;

  -- Lock the session row to serialize against concurrent QR/code check-ins
  -- and repeated finalization requests.
  SELECT s.course_id, s.session_date, s.status
    INTO v_course_id, v_session_date, v_status
    FROM public.attendance_sessions s
   WHERE s.id = p_session_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'attendance session not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.can_manage_course_attendance(v_course_id) THEN
    RAISE EXCEPTION 'you cannot manage attendance for that course'
      USING ERRCODE = '42501';
  END IF;

  IF v_status = 'finalized' THEN
    SELECT count(*)::int,
           count(*) FILTER (WHERE r.status = 'present')::int,
           count(*) FILTER (WHERE r.status = 'late')::int,
           count(*) FILTER (WHERE r.status = 'absent')::int
      INTO v_total, v_present, v_late, v_absent
      FROM public.attendance_records r
     WHERE r.session_id = p_session_id;

    RETURN QUERY SELECT true, v_total, v_present, v_late, v_absent, 0;
    RETURN;
  END IF;

  -- Insert ABSENT for any active enrolled student who does not yet have a
  -- record for this session.
  INSERT INTO public.attendance_records (session_id, student_id, status, marked_by, marked_at)
  SELECT p_session_id, e.student_id, 'absent', v_actor_id, clock_timestamp()
    FROM public.course_enrollments e
    JOIN public.profiles p ON p.id = e.student_id
   WHERE e.course_id = v_course_id
     AND e.enrolled_on <= v_session_date
     AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= v_session_date)
     AND p.role = 'student'
     AND p.account_status = 'active'
     AND p.registration_status = 'approved'
     AND NOT EXISTS (
       SELECT 1
         FROM public.attendance_records r
        WHERE r.session_id = p_session_id
          AND r.student_id = e.student_id
     )
  ON CONFLICT (session_id, student_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  -- Convert any remaining pending records to ABSENT while preserving PRESENT/LATE.
  UPDATE public.attendance_records
     SET status = 'absent',
         marked_by = v_actor_id,
         marked_at = clock_timestamp()
   WHERE session_id = p_session_id
     AND status = 'pending';

  GET DIAGNOSTICS v_updated = ROW_COUNT;

  -- Mark session finalized only after all records have been processed.
  UPDATE public.attendance_sessions
     SET status = 'finalized'
   WHERE id = p_session_id;

  SELECT count(*)::int,
         count(*) FILTER (WHERE r.status = 'present')::int,
         count(*) FILTER (WHERE r.status = 'late')::int,
         count(*) FILTER (WHERE r.status = 'absent')::int
    INTO v_total, v_present, v_late, v_absent
    FROM public.attendance_records r
   WHERE r.session_id = p_session_id;

  RETURN QUERY SELECT false, v_total, v_present, v_late, v_absent, (v_inserted + v_updated);
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_attendance_session(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.finalize_attendance_session(uuid) TO classvault_app;
