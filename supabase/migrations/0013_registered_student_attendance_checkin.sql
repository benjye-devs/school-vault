CREATE OR REPLACE FUNCTION public.sync_attendance_session_students(p_session_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_inserted integer;
  v_course_id uuid;
  v_session_date date;
  v_all_approved_students boolean;
BEGIN
  SELECT s.course_id,
         s.session_date,
         s.status = 'draft' AND s.attendance_code_hash IS NOT NULL
    INTO v_course_id, v_session_date, v_all_approved_students
    FROM public.attendance_sessions s
   WHERE s.id = p_session_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'attendance session not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.can_manage_course_attendance(v_course_id) THEN
    RAISE EXCEPTION 'you cannot manage attendance for that course'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.attendance_records (session_id, student_id, status)
  SELECT p_session_id, p.id, 'pending'
    FROM public.profiles p
   WHERE p.role = 'student'
     AND p.account_status = 'active'
     AND p.registration_status = 'approved'
     AND (
       v_all_approved_students
       OR EXISTS (
         SELECT 1
           FROM public.course_enrollments e
          WHERE e.course_id = v_course_id
            AND e.student_id = p.id
            AND e.enrolled_on <= v_session_date
            AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= v_session_date)
       )
     )
  ON CONFLICT (session_id, student_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END $$;

CREATE OR REPLACE FUNCTION public.guard_attendance_record_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_course_id uuid;
  v_session_date date;
  v_has_attendance_code boolean;
BEGIN
  IF TG_OP = 'INSERT' OR TG_OP = 'UPDATE' THEN
    SELECT course_id, session_date, attendance_code_hash IS NOT NULL
      INTO v_course_id, v_session_date, v_has_attendance_code
      FROM public.attendance_sessions
     WHERE id = NEW.session_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'attendance session not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_has_attendance_code THEN
      IF NOT EXISTS (
        SELECT 1
          FROM public.profiles p
         WHERE p.id = NEW.student_id
           AND p.role = 'student'
           AND p.account_status = 'active'
           AND p.registration_status = 'approved'
      ) THEN
        RAISE EXCEPTION 'student is not eligible for code-based attendance'
          USING ERRCODE = '42501';
      END IF;
    ELSIF NOT EXISTS (
      SELECT 1
        FROM public.course_enrollments e
       WHERE e.course_id = v_course_id
         AND e.student_id = NEW.student_id
         AND e.enrolled_on <= v_session_date
         AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= v_session_date)
    ) THEN
      RAISE EXCEPTION 'student is not enrolled in this course on the session date'
        USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'UPDATE'
       AND current_setting('app.attendance_checkin', true) = '1'
       AND public.current_user_role() = 'student'
       AND public.current_user_id() = OLD.student_id
       AND NEW.student_id = OLD.student_id
       AND NEW.session_id = OLD.session_id
       AND OLD.status = 'pending'
       AND NEW.status IN ('present', 'late') THEN
      NEW.marked_by := public.current_user_id();
      NEW.marked_at := clock_timestamp();
      RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT'
       AND v_has_attendance_code
       AND current_setting('app.attendance_checkin', true) = '1'
       AND public.current_user_role() = 'student'
       AND public.current_user_id() = NEW.student_id
       AND NEW.status = 'pending' THEN
      RETURN NEW;
    END IF;

    IF NOT public.is_trusted_server() AND NOT public.can_manage_course_attendance(v_course_id) THEN
      RAISE EXCEPTION 'you cannot mark or update attendance for that course'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.status IS DISTINCT FROM 'pending' THEN
      IF NEW.marked_by IS NULL THEN
        NEW.marked_by := public.current_user_id();
      END IF;
      IF NEW.marked_at IS NULL THEN
        NEW.marked_at := now();
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF NOT (public.is_admin() OR public.is_trusted_server()) THEN
      RAISE EXCEPTION 'only an administrator can delete attendance records'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.submit_attendance_code(
  p_session_id uuid,
  p_verified_hash text
) RETURNS public.attendance_record_status
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_session public.attendance_sessions%ROWTYPE;
  v_now timestamptz;
  v_status public.attendance_record_status;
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
    RAISE EXCEPTION 'invalid attendance code or session' USING ERRCODE = 'P0001';
  END IF;

  IF v_session.attendance_code_revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'attendance code revoked' USING ERRCODE = 'P0001';
  END IF;

  v_now := clock_timestamp();
  IF v_now > v_session.attendance_code_expires_at
     AND (
       v_session.attendance_late_deadline IS NULL
       OR v_now > v_session.attendance_late_deadline
     ) THEN
    RAISE EXCEPTION 'attendance code expired' USING ERRCODE = 'P0001';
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

  PERFORM set_config('app.attendance_checkin', '1', true);
  INSERT INTO public.attendance_records (session_id, student_id, status)
  VALUES (p_session_id, public.current_user_id(), 'pending')
  ON CONFLICT (session_id, student_id) DO NOTHING;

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

  RETURN v_status;
END $$;

REVOKE ALL ON FUNCTION public.submit_attendance_code(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_attendance_code(uuid, text) TO classvault_app;

CREATE OR REPLACE FUNCTION public.get_attendance_code_for_checkin(p_session_id uuid)
RETURNS TABLE (
  attendance_code_hash text,
  attendance_code_salt text,
  attendance_code_expires_at timestamptz,
  attendance_late_deadline timestamptz,
  attendance_code_revoked_at timestamptz,
  status public.attendance_session_status,
  record_status public.attendance_record_status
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
         COALESCE(r.status, 'pending'::public.attendance_record_status)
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
     AND s.attendance_code_hash IS NOT NULL;
END $$;

REVOKE ALL ON FUNCTION public.get_attendance_code_for_checkin(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_attendance_code_for_checkin(uuid) TO classvault_app;

DROP POLICY IF EXISTS attendance_sessions_select ON public.attendance_sessions;
CREATE POLICY attendance_sessions_select ON public.attendance_sessions
  FOR SELECT USING (
    public.is_approved_user()
    AND (
      public.is_admin()
      OR (public.is_course_rep() AND public.is_representative_for(course_id))
      OR status = 'finalized'
      OR (
        public.current_user_role() = 'student'
        AND status = 'draft'
        AND attendance_code_hash IS NOT NULL
        AND attendance_code_revoked_at IS NULL
        AND now() <= COALESCE(attendance_late_deadline, attendance_code_expires_at)
      )
    )
  );

INSERT INTO public.attendance_records (session_id, student_id, status)
SELECT s.id, p.id, 'pending'
  FROM public.attendance_sessions s
 CROSS JOIN public.profiles p
 WHERE s.status = 'draft'
   AND s.attendance_code_hash IS NOT NULL
   AND s.attendance_code_revoked_at IS NULL
   AND now() <= COALESCE(s.attendance_late_deadline, s.attendance_code_expires_at)
   AND p.role = 'student'
   AND p.account_status = 'active'
   AND p.registration_status = 'approved'
ON CONFLICT (session_id, student_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  name text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.schema_migrations (name)
VALUES ('0013_registered_student_attendance_checkin.sql')
ON CONFLICT (name) DO NOTHING;
