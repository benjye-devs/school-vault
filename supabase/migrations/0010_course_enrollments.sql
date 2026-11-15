-- ---------------------------------------------------------------------------
-- Course enrollment history
--
-- Attendance records are now seeded only for students enrolled in the
-- session's course on the session date. The legacy attendance roster is
-- backfilled using each student's first recorded session in each course.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.course_enrollments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id     uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  student_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  enrolled_on   date NOT NULL DEFAULT current_date,
  withdrawn_on  date,
  created_by    uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT course_enrollments_dates_check
    CHECK (withdrawn_on IS NULL OR withdrawn_on >= enrolled_on)
);

CREATE UNIQUE INDEX IF NOT EXISTS course_enrollments_one_active_idx
  ON public.course_enrollments (course_id, student_id)
  WHERE withdrawn_on IS NULL;

CREATE INDEX IF NOT EXISTS course_enrollments_course_dates_idx
  ON public.course_enrollments (course_id, enrolled_on, withdrawn_on);

CREATE INDEX IF NOT EXISTS course_enrollments_student_course_idx
  ON public.course_enrollments (student_id, course_id);

INSERT INTO public.course_enrollments (course_id, student_id, enrolled_on)
SELECT s.course_id, r.student_id, GREATEST(MIN(s.session_date), MIN(p.created_at::date))
  FROM public.attendance_records r
  JOIN public.attendance_sessions s ON s.id = r.session_id
  JOIN public.profiles p ON p.id = r.student_id
 WHERE p.role = 'student'
 GROUP BY s.course_id, r.student_id
ON CONFLICT DO NOTHING;

ALTER TABLE public.course_enrollments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS course_enrollments_select ON public.course_enrollments;
CREATE POLICY course_enrollments_select ON public.course_enrollments
  FOR SELECT USING (
    public.is_admin()
    OR (
      public.is_course_rep()
      AND public.is_representative_for(course_id)
    )
    OR student_id = public.current_user_id()
  );

DROP POLICY IF EXISTS course_enrollments_insert_admin ON public.course_enrollments;
CREATE POLICY course_enrollments_insert_admin ON public.course_enrollments
  FOR INSERT WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS course_enrollments_update_admin ON public.course_enrollments;
CREATE POLICY course_enrollments_update_admin ON public.course_enrollments
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Enrollment history is retained; administrators withdraw an active record.
DROP POLICY IF EXISTS course_enrollments_delete_admin ON public.course_enrollments;
CREATE POLICY course_enrollments_delete_admin ON public.course_enrollments
  FOR DELETE USING (public.is_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.course_enrollments TO classvault_app;

-- Keep the existing function interface used by attendance services, but seed
-- only students enrolled in this course on the session date.
CREATE OR REPLACE FUNCTION public.sync_attendance_session_students(p_session_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_inserted integer;
  v_course_id uuid;
  v_session_date date;
BEGIN
  SELECT s.course_id, s.session_date
    INTO v_course_id, v_session_date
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
  SELECT p_session_id, e.student_id, 'pending'
    FROM public.course_enrollments e
    JOIN public.profiles p ON p.id = e.student_id
   WHERE e.course_id = v_course_id
     AND e.enrolled_on <= v_session_date
     AND (e.withdrawn_on IS NULL OR e.withdrawn_on >= v_session_date)
     AND p.role = 'student'
     AND p.account_status = 'active'
     AND p.registration_status = 'approved'
  ON CONFLICT (session_id, student_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$$;

GRANT EXECUTE ON FUNCTION public.sync_attendance_session_students(uuid) TO classvault_app;

CREATE OR REPLACE FUNCTION public.guard_attendance_record_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_course_id uuid;
  v_session_date date;
BEGIN
  IF TG_OP = 'INSERT' OR TG_OP = 'UPDATE' THEN
    SELECT course_id, session_date
      INTO v_course_id, v_session_date
      FROM public.attendance_sessions
     WHERE id = NEW.session_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'attendance session not found' USING ERRCODE = 'P0002';
    END IF;

    IF NOT public.can_manage_course_attendance(v_course_id) THEN
      RAISE EXCEPTION 'you cannot manage attendance for that course'
        USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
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

    IF NEW.status IS DISTINCT FROM 'pending' THEN
      NEW.marked_by := public.current_user_id();
      NEW.marked_at := now();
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
